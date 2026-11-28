#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { main as planRuntimeProjectionV3Cli } from "../scripts/plan-runtime-projection-v3.mjs";
import { loadRunnerProfilesV3Registry } from "./runner-profiles-v3.mjs";
import {
  CODEX_CUSTOM_AGENT_METADATA,
  applyRuntimeProjectionV3NeutralMirrors,
  codexCustomAgentSeed,
  loadRuntimeProjectionV3OwnedKeys,
  planRuntimeProjectionV3,
  readRuntimeProjectionV3Baselines,
} from "./runtime-projection-v3.mjs";

const registry = loadRunnerProfilesV3Registry();
const targetPaths = [
  ".claude/settings.json",
  ".claude/pipeline.json",
  ".claude/pipeline.yaml",
  ".codex/config.toml",
  ".codex/agents/implementor.toml",
  ".codex/agents/critic.toml",
  ".codex/agents/critic-high-risk.toml",
  ".codex/agents/consult-advisor.toml",
];

const PREFIX = "# unowned-prefix\nlanguage:\n  human_facing: en\n  unowned_language_sentinel: exact\ncustomBefore: exact\n";
const OWNED = "modelRouting:\n  stale: true\n";
const LEGACY_RUNNER_ROUTES = "runnerRoutes:\n  worktype_feature_advisor:\n    runner: claude\n  worktype_mini_advisor:\n    runner: claude\n";
const SUFFIX = "unownedAfter: exact\n";

assert.match(
  CODEX_CUSTOM_AGENT_METADATA.critic.developerInstructions,
  /bootstrap role is closed as critic[\s\S]*compact critic path[\s\S]*never Elephant onboarding, State, handover, or history/u,
  "Codex Critic projection must close its bootstrap role before the generic SessionStart reminder",
);

for (const role of ["implementor", "critic"]) {
  const source = readFileSync(join(process.cwd(), ".codex", "agents", `${role}.toml`), "utf8");
  const requiredInstruction = codexCustomAgentSeed(role).match(/^developer_instructions = (.+)$/mu)?.[1];
  assert.ok(requiredInstruction && source.includes(`developer_instructions = ${requiredInstruction}`), `source ${role} role must carry the consumer developer instructions`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function completeIntent() {
  return {
    schema: "pipeline.user.v3",
    language: { human_facing: "de", agent_facing: "en" },
    agent_runtime: "other",
    runners: { enabled: ["claude", "codex"], default: "codex" },
    routing: { profiles: clone(registry.profiles), duties: clone(registry.duties) },
    usage: { common_projection: "pipeline.runner-usage.v1", raw_persistence: "none" },
    autonomy: { push_policy: "gated", branch_model: "feature-branch", wip_limit: 1 },
    gates: { dev_plan: "blocking", push: "blocking", security: "warn", claude_md_max_lines: 300 },
    critic_export: clone(registry.criticExportPolicy),
    session: { keep_awake: true },
  };
}

function writeFixture(root, { pipelineYaml = `${PREFIX}${OWNED}${LEGACY_RUNNER_ROUTES}${SUFFIX}` } = {}) {
  const files = {
    ".claude/settings.json": "{\n  \"unowned\": true\n}\n",
    ".claude/pipeline.json": "{\n  \"project\": \"fixture\",\n  \"unowned\": true\n}\n",
    ".claude/pipeline.yaml": pipelineYaml,
    ".codex/config.toml": "profile = \"keep\"\n",
    ".codex/agents/implementor.toml": "model = \"old\"\nmodel_reasoning_effort = \"low\"\nname = \"keep\"\n[metadata]\nmodel = \"nested\"\n",
    ".codex/agents/critic.toml": "model = \"old\"\nmodel_reasoning_effort = \"medium\"\nname = \"keep\"\n[metadata]\nmodel_reasoning_effort = \"nested\"\n",
    ".codex/agents/critic-high-risk.toml": "model = \"old\"\nmodel_reasoning_effort = \"medium\"\nname = \"keep-high-risk\"\n[metadata]\nmodel_reasoning_effort = \"nested\"\n",
    ".codex/agents/consult-advisor.toml": "name = \"stale\"\n",
  };
  for (const [path, bytes] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, ".."), { recursive: true });
    writeFileSync(absolute, bytes);
  }
}

function fixtureRoot(options) {
  const root = mkdtempSync(join(tmpdir(), "runtime-projection-v3-test-"));
  writeFixture(root, options);
  return root;
}

/** Seed the neutral authority tier (ADR-0054) so mirror projection has something to sync. */
function writeNeutralMirror(root, { pipelineYaml, pipelineJson } = {}) {
  mkdirSync(join(root, "project"), { recursive: true });
  writeFileSync(join(root, "project/pipeline.yaml"), pipelineYaml ?? `${PREFIX}${OWNED}onlyAtNeutralTier: true\n`);
  writeFileSync(join(root, "project/pipeline.json"), pipelineJson ?? "{\n  \"pipelineUpdateChannel\": \"alpha\",\n  \"unowned\": true\n}\n");
}

function target(plan, path) {
  return plan.targets.find((entry) => entry.path === path);
}

let passed = 0;
const failures = [];
function test(name, run) {
  try {
    run();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    console.error(`FAIL ${name} -- ${error.message}`);
  }
}

test("V3 plan projects epic/feature advisory and excludes mini advisory", () => {
  const root = fixtureRoot();
  try {
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "ready");
    assert.equal(plan.schema, "pipeline.runtime-projection-plan.v3");
    const claude = target(plan, ".claude/pipeline.yaml");
    assert.match(claude.after.bytes, /advisor_epic:\n    model: opus\n    effort: not-applicable/u);
    assert.match(claude.after.bytes, /advisor_feature:\n    model: opus\n    effort: not-applicable/u);
    assert.doesNotMatch(claude.after.bytes, /advisor_mini/u);
    assert.doesNotMatch(claude.after.bytes, /runnerRoutes/u);
    assert.doesNotMatch(claude.after.bytes, /worktype_mini_advisor/u);
    assert.match(claude.after.bytes, /criticExport:\n  policy: pipeline\.critic-export-policy\.v1/u);
    assert.match(claude.after.bytes, /hostGate: visible-not-bypassed/u);
    assert.match(claude.after.bytes, /providerGate: visible-not-bypassed/u);
    assert.match(claude.after.bytes, /elephant_epic_design/u);
    assert.match(claude.after.bytes, /Adapter selector catalog — Claude aliases: haiku, opus, sonnet; Codex\/OpenAI model IDs: gpt-6-luna, gpt-6-sol\./u);
    assert.match(claude.after.bytes, /language:\n  human_facing: de\n  unowned_language_sentinel: exact/u);
    assert.match(claude.after.bytes, /language:\n  human_facing: de\n  unowned_language_sentinel: exact\nsession:\n  keep_awake: true\ncustomBefore: exact\n/u);
    assert.ok(claude.after.bytes.endsWith(SUFFIX));
    assert.ok(claude.unowned.preserved);
    assert.deepEqual(claude.routes.filter((route) => route.cell.kind === "advisory-profile").map((route) => route.cell.profileId), ["epic", "feature"]);
    const calibration = JSON.parse(target(plan, ".claude/pipeline.json").after.bytes);
    assert.deepEqual(calibration.humanRoles, { po: { displayLabel: "PO" } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("advisor export consent is source-only and never changes runtime projection bytes", () => {
  const root = fixtureRoot();
  try {
    const missing = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    const declinedIntent = completeIntent();
    declinedIntent.advisor_export = { consent: "declined" };
    const declined = planRuntimeProjectionV3(declinedIntent, { baselines: readRuntimeProjectionV3Baselines(root) });
    const approvedIntent = completeIntent();
    approvedIntent.advisor_export = { consent: "approved" };
    const approved = planRuntimeProjectionV3(approvedIntent, { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(missing.status, "ready");
    assert.equal(declined.status, "ready");
    assert.equal(approved.status, "ready");
    assert.deepEqual(
      declined.targets.map(({ path, after }) => [path, after.sha256]),
      missing.targets.map(({ path, after }) => [path, after.sha256]),
    );
    assert.deepEqual(
      approved.targets.map(({ path, after }) => [path, after.sha256]),
      missing.targets.map(({ path, after }) => [path, after.sha256]),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 owns the Codex advisor custom-agent target", () => {
  const manifest = loadRuntimeProjectionV3OwnedKeys();
  const advisor = manifest.targets.find((entry) => entry.path === ".codex/agents/consult-advisor.toml");
  assert.equal(advisor.projection, "codex-advisor-agent-v3");
  assert.deepEqual(advisor.cell, { kind: "duty", dutyId: "advisory" });
  assert.deepEqual(advisor.ownedKeys, ["name", "description", "model", "model_reasoning_effort", "developer_instructions", "sandbox_mode"]);
  const humanRoles = manifest.targets.find((entry) => entry.path === ".claude/pipeline.json");
  assert.deepEqual(humanRoles.ownedKeys, ["humanRoles.po.displayLabel"]);
  const claude = manifest.targets.find((entry) => entry.path === ".claude/pipeline.yaml");
  assert.equal(claude.bindings.some((entry) => entry.targetKey === "advisor_mini"), false);
  assert.ok(claude.ownedKeys.includes("runnerRoutes"), "legacy runnerRoutes must be removed as an owned V3 projection");
  assert.ok(claude.ownedKeys.includes("session.keep_awake"), "session power is an explicit owned V3 projection");
});

// C21H (AC-108, CGF-03): the second projected Codex Critic role. Same closed read-only developer instructions as `critic`, its own effort from the
// registered `critic_high_risk` duty cell (no new configuration key), and a project that lacks the file gets it through the existing plan.
const HIGH_RISK_PATH = ".codex/agents/critic-high-risk.toml";

test("C21H V3 owns the critic-high-risk Codex custom agent with the critic_high_risk duty and the critic developer instructions", () => {
  const manifest = loadRuntimeProjectionV3OwnedKeys();
  const entry = manifest.targets.find((item) => item.path === HIGH_RISK_PATH);
  assert.ok(entry, "the owned-key manifest names the second Critic role");
  assert.equal(entry.projection, "codex-custom-agent-v3");
  // C22 (QG-04, restated in place): both Codex Critic roles also own `sandbox_mode` (read-only); the original two keys are unchanged.
  assert.deepEqual(entry.ownedKeys, ["model", "model_reasoning_effort", "sandbox_mode"]);
  assert.deepEqual(entry.cell, { kind: "duty", dutyId: "critic_high_risk" });
  const role = CODEX_CUSTOM_AGENT_METADATA["critic-high-risk"];
  assert.equal(role.name, "critic-high-risk");
  assert.equal(role.developerInstructions, CODEX_CUSTOM_AGENT_METADATA.critic.developerInstructions);
  assert.match(codexCustomAgentSeed("critic-high-risk"), /^name = "critic-high-risk"\n/u);
  const instructionLine = (seed) => seed.match(/^developer_instructions = (.+)$/mu)?.[1];
  assert.ok(instructionLine(codexCustomAgentSeed("critic-high-risk")), "the seed carries developer instructions");
  assert.equal(instructionLine(codexCustomAgentSeed("critic-high-risk")), instructionLine(codexCustomAgentSeed("critic")), "same closed read-only Critic instructions");
  assert.throws(() => codexCustomAgentSeed("not-a-role"), /unknown Codex custom-agent role/u);
});

test("C21H V3 projects the critic-high-risk model and effort from the critic_high_risk duty, apart from critic", () => {
  const root = fixtureRoot();
  try {
    const baselines = readRuntimeProjectionV3Baselines(root);
    assert.equal(baselines[HIGH_RISK_PATH].status, "present", "the baseline reader reads the second Critic role like the advisor");
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines });
    assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
    const highRisk = target(plan, HIGH_RISK_PATH);
    const duty = registry.duties.critic_high_risk.codex;
    assert.match(highRisk.after.bytes, new RegExp(`^model = "${duty.selector.value}"$`, "mu"));
    assert.match(highRisk.after.bytes, new RegExp(`^model_reasoning_effort = "${duty.effort}"$`, "mu"));
    assert.deepEqual(highRisk.route.cell, { kind: "duty", dutyId: "critic_high_risk" });
    assert.equal(highRisk.route.requested.effort, duty.effort);
    assert.notEqual(highRisk.route.requested.effort, target(plan, ".codex/agents/critic.toml").route.requested.effort, "the second role exists to carry a different effort");
    assert.match(highRisk.after.bytes, /name = "keep-high-risk"/u, "unowned top-level keys stay byte-for-byte");
    assert.match(highRisk.after.bytes, /\[metadata\]\nmodel_reasoning_effort = "nested"\n/u, "a nested key of the same name is not an owned key");
    // C22 (QG-04, restated in place): the owned key list now also names the sandbox.
    assert.deepEqual(plan.ownedKeyManifest.targets.find((item) => item.path === HIGH_RISK_PATH).ownedKeys, ["model", "model_reasoning_effort", "sandbox_mode"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C21H a project without the critic-high-risk file plans it as a first-time addition from the seed instead of failing", () => {
  const root = fixtureRoot();
  try {
    unlinkSync(join(root, HIGH_RISK_PATH));
    const baselines = readRuntimeProjectionV3Baselines(root);
    assert.equal(baselines[HIGH_RISK_PATH].status, "absent");
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines });
    assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
    const highRisk = target(plan, HIGH_RISK_PATH);
    assert.equal(highRisk.before.status, "absent");
    assert.equal(highRisk.changed, true);
    assert.equal(highRisk.after.status, "present");
    const duty = registry.duties.critic_high_risk.codex;
    assert.equal(highRisk.after.bytes, codexCustomAgentSeed("critic-high-risk").replace('model = ""', `model = "${duty.selector.value}"`).replace('model_reasoning_effort = ""', `model_reasoning_effort = "${duty.effort}"`));
    assert.equal(plan.decisionConflicts.some((conflict) => conflict.target === HIGH_RISK_PATH), false, "an absent file owes no model decision");
    for (const path of targetPaths.filter((item) => item !== HIGH_RISK_PATH)) assert.ok(target(plan, path), `${path} is still planned`);
    // The same plan from baselines that never heard of the new file (a caller that predates it) still plans, never throws.
    const withoutKey = { ...baselines };
    delete withoutKey[HIGH_RISK_PATH];
    assert.equal(planRuntimeProjectionV3(completeIntent(), { baselines: withoutKey }).status, "ready");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C22 (AC-108, PO decision 2026-11-09): both Codex Critic roles carry a read-only sandbox. `implementor` does not.
const CRITIC_PATHS = [".codex/agents/critic.toml", HIGH_RISK_PATH];
const SANDBOX_LINE = 'sandbox_mode = "read-only"';

test("C22 the Critic seeds end with the read-only sandbox after developer_instructions and the implementor seed has none", () => {
  for (const role of ["critic", "critic-high-risk"]) {
    const lines = codexCustomAgentSeed(role).split("\n");
    assert.equal(lines.at(-1), "", "one final LF");
    assert.equal(lines.at(-2), SANDBOX_LINE, `${role} seed ends with the sandbox line`);
    assert.match(lines.at(-3), /^developer_instructions = /u, `${role} sandbox line follows developer_instructions`);
  }
  assert.doesNotMatch(codexCustomAgentSeed("implementor"), /sandbox_mode/u);
  const manifest = loadRuntimeProjectionV3OwnedKeys();
  for (const path of CRITIC_PATHS) {
    assert.deepEqual(manifest.targets.find((entry) => entry.path === path).ownedKeys, ["model", "model_reasoning_effort", "sandbox_mode"], path);
  }
  assert.deepEqual(manifest.targets.find((entry) => entry.path === ".codex/agents/implementor.toml").ownedKeys, ["model", "model_reasoning_effort"]);
});

test("C22 old Critic seed bytes in, new bytes out: the existing plan adds the sandbox line, byte-identical to the new seed", () => {
  for (const [path, role, dutyId] of [[CRITIC_PATHS[0], "critic", "critic_normal"], [CRITIC_PATHS[1], "critic-high-risk", "critic_high_risk"]]) {
    const duty = registry.duties[dutyId].codex;
    const oldSeed = codexCustomAgentSeed(role).replace(`${SANDBOX_LINE}\n`, "")
      .replace('model = ""', 'model = "old-model"').replace('model_reasoning_effort = ""', 'model_reasoning_effort = "low"');
    assert.doesNotMatch(oldSeed, /sandbox_mode/u);
    const root = fixtureRoot();
    try {
      writeFileSync(join(root, path), oldSeed);
      const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
      assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
      const planned = target(plan, path);
      assert.equal(planned.changed, true);
      assert.match(planned.after.bytes, /^developer_instructions = .*\nsandbox_mode = "read-only"\n$/mu, "the key follows developer_instructions as the last line");
      assert.equal(planned.after.bytes, codexCustomAgentSeed(role).replace('model = ""', `model = "${duty.selector.value}"`).replace('model_reasoning_effort = ""', `model_reasoning_effort = "${duty.effort}"`));
      // A second plan from the planned bytes is a no-change plan.
      writeFileSync(join(root, path), planned.after.bytes);
      assert.equal(target(planNoThrow(root), path).changed, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

function planNoThrow(root) {
  const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
  assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
  return plan;
}

test("C22 a hand-edited sandbox value is re-projected like the other owned keys and a missing key lands before any table", () => {
  const root = fixtureRoot();
  try {
    writeFileSync(join(root, CRITIC_PATHS[0]), 'model = "old"\nmodel_reasoning_effort = "medium"\nsandbox_mode = "workspace-write"\nname = "keep"\n[metadata]\nsandbox_mode = "nested"\n');
    const plan = planNoThrow(root);
    const edited = target(plan, CRITIC_PATHS[0]);
    assert.match(edited.after.bytes, /^sandbox_mode = "read-only"$/mu);
    assert.doesNotMatch(edited.after.bytes, /workspace-write/u);
    assert.match(edited.after.bytes, /\[metadata\]\nsandbox_mode = "nested"\n/u, "a nested key of the same name is not the owned key");
    // The writeFixture critic-high-risk file has a table and no sandbox key: the key is inserted into the top-level block, never into the table.
    const inserted = target(plan, HIGH_RISK_PATH).after.bytes;
    assert.match(inserted, /name = "keep-high-risk"\nsandbox_mode = "read-only"\n\[metadata\]\n/u);
    assert.equal(plan.decisionConflicts.some((conflict) => CRITIC_PATHS.includes(conflict.target) && conflict.differences.some((d) => d.key === "sandbox_mode")), false, "the sandbox is not a model decision");
    // The implementor is untouched by the sandbox.
    assert.doesNotMatch(target(plan, ".codex/agents/implementor.toml").after.bytes, /sandbox_mode/u);
    // A key the strict reader cannot patch (single-quoted) is refused as an unreadable baseline, never duplicated by an insert.
    writeFileSync(join(root, CRITIC_PATHS[0]), "model = \"old\"\nmodel_reasoning_effort = \"medium\"\nsandbox_mode = 'read-only'\n");
    const refused = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(refused.status, "invalid-baseline");
    assert.match(JSON.stringify(refused.diagnostics), /unreadable top-level sandbox_mode/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C22 an absent critic-high-risk file is planned from the new seed with the sandbox", () => {
  const root = fixtureRoot();
  try {
    unlinkSync(join(root, HIGH_RISK_PATH));
    const plan = planNoThrow(root);
    assert.match(target(plan, HIGH_RISK_PATH).after.bytes, /\nsandbox_mode = "read-only"\n$/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 planning is deterministic, read-only, and byte-preserving", () => {
  const root = fixtureRoot();
  try {
    const before = Object.fromEntries(targetPaths.map((path) => [path, readFileSync(join(root, path), "utf8")]));
    const baselines = readRuntimeProjectionV3Baselines(root);
    const first = planRuntimeProjectionV3(completeIntent(), { source: "fixture", baselines });
    const second = planRuntimeProjectionV3(completeIntent(), { source: "fixture", baselines });
    assert.deepEqual(second, first);
    assert.ok(first.targets.filter((entry) => entry.unowned).every((entry) => entry.unowned.preserved));
    assert.deepEqual(Object.fromEntries(targetPaths.map((path) => [path, readFileSync(join(root, path), "utf8")])), before);
    assert.match(target(first, ".codex/agents/implementor.toml").after.bytes, /model = "gpt-6-luna"/u);
    assert.match(target(first, ".codex/agents/critic.toml").after.bytes, /model = "gpt-6-sol"/u);
    assert.equal(target(first, ".codex/agents/critic.toml").route.requested.effort, "medium");
    assert.match(target(first, ".codex/agents/consult-advisor.toml").after.bytes, /sandbox_mode = "read-only"/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 repeated projection is a no-change plan", () => {
  const root = fixtureRoot();
  try {
    const first = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    const projected = Object.fromEntries(first.targets.map((entry) => [entry.path, { status: "present", bytes: entry.after.bytes }]));
    const second = planRuntimeProjectionV3(completeIntent(), { baselines: projected });
    assert.equal(second.status, "ready");
    assert.ok(second.targets.every((entry) => !entry.changed));
    assert.equal(second.decisionConflicts.length, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 YAML rendering uses one final LF for a terminal generated projection", () => {
  const root = fixtureRoot({ pipelineYaml: `${PREFIX}${OWNED}` });
  try {
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "ready");
    const bytes = target(plan, ".claude/pipeline.yaml").after.bytes;
    assert.ok(bytes.endsWith("\n"));
    assert.equal(bytes.endsWith("\n\n"), false);
    assert.equal(
      bytes.slice(-"  providerGate: visible-not-bypassed\n".length),
      "  providerGate: visible-not-bypassed\n",
      "the terminal owned criticExport block has exactly one final LF",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 YAML rendering keeps the generated separator before an unowned following block", () => {
  const root = fixtureRoot({ pipelineYaml: `${PREFIX}${OWNED}${SUFFIX}` });
  try {
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "ready");
    const bytes = target(plan, ".claude/pipeline.yaml").after.bytes;
    assert.ok(bytes.endsWith(SUFFIX));
    assert.equal(
      bytes.slice(bytes.indexOf("  providerGate: visible-not-bypassed")),
      "  providerGate: visible-not-bypassed\n\nunownedAfter: exact\n",
      "the unowned following header keeps the generated blank-line separator",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 YAML rendering preserves CRLF placement for terminal and nonterminal projections", () => {
  for (const [name, baseline, expectedEnd] of [
    ["terminal", `${PREFIX}${OWNED}`, "  providerGate: visible-not-bypassed\r\n"],
    ["nonterminal", `${PREFIX}${OWNED}${SUFFIX}`, "  providerGate: visible-not-bypassed\r\n\r\nunownedAfter: exact\r\n"],
  ]) {
    const root = fixtureRoot({ pipelineYaml: baseline.replace(/\n/gu, "\r\n") });
    try {
      const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
      assert.equal(plan.status, "ready", name);
      const bytes = target(plan, ".claude/pipeline.yaml").after.bytes;
      assert.equal(/(?<!\r)\n/u.test(bytes), false, `${name} must not introduce LF-only endings`);
      assert.ok(bytes.endsWith(expectedEnd), name);
      if (name === "terminal") assert.equal(bytes.endsWith("\r\n\r\n"), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("V3 regeneration removes manual terminal YAML whitespace drift", () => {
  const root = fixtureRoot({ pipelineYaml: `${PREFIX}${OWNED}` });
  try {
    const first = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(first.status, "ready");
    const canonical = target(first, ".claude/pipeline.yaml").after.bytes;
    const drifted = Object.fromEntries(first.targets.map((entry) => [entry.path, { status: "present", bytes: entry.after.bytes }]));
    drifted[".claude/pipeline.yaml"] = { status: "present", bytes: `${canonical}\n` };
    const repaired = planRuntimeProjectionV3(completeIntent(), { baselines: drifted });
    assert.equal(repaired.status, "ready");
    assert.equal(target(repaired, ".claude/pipeline.yaml").changed, true);
    assert.equal(target(repaired, ".claude/pipeline.yaml").after.bytes, canonical);
    const stable = planRuntimeProjectionV3(completeIntent(), {
      baselines: Object.fromEntries(repaired.targets.map((entry) => [entry.path, { status: "present", bytes: entry.after.bytes }])),
    });
    assert.equal(target(stable, ".claude/pipeline.yaml").changed, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 language projection changes only the owned human_facing scalar", () => {
  const root = fixtureRoot();
  try {
    const intent = completeIntent();
    const de = planRuntimeProjectionV3(intent, { baselines: readRuntimeProjectionV3Baselines(root) });
    const deBytes = target(de, ".claude/pipeline.yaml").after.bytes;
    assert.match(deBytes, /human_facing: de/u);
    assert.match(deBytes, /unowned_language_sentinel: exact/u);
    intent.language.human_facing = "en";
    const en = planRuntimeProjectionV3(intent, { baselines: readRuntimeProjectionV3Baselines(root) });
    const enBytes = target(en, ".claude/pipeline.yaml").after.bytes;
    assert.match(enBytes, /human_facing: en/u);
    assert.equal(enBytes.replace("human_facing: en", "human_facing: de"), deBytes);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 projects keep-awake explicitly and maps an omitted legacy source to disabled", () => {
  const root = fixtureRoot();
  try {
    const enabled = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.match(target(enabled, ".claude/pipeline.yaml").after.bytes, /session:\n  keep_awake: true\n/u);
    const legacy = completeIntent();
    delete legacy.session;
    const disabled = planRuntimeProjectionV3(legacy, { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(disabled.status, "ready");
    assert.match(target(disabled, ".claude/pipeline.yaml").after.bytes, /session:\n  keep_awake: false\n/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C29e T10: parallel_reminder_every stays in pipeline.user.yaml; the runtime session block keeps only keep_awake", () => {
  const root = fixtureRoot();
  try {
    const intent = completeIntent();
    intent.session = { keep_awake: true, parallel_reminder_every: 10 };
    const plan = planRuntimeProjectionV3(intent, { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "ready");
    const bytes = target(plan, ".claude/pipeline.yaml").after.bytes;
    assert.match(bytes, /session:\n  keep_awake: true\n/u);
    assert.equal(bytes.includes("parallel_reminder_every"), false, "the hooks read N from pipeline.user.yaml, never from the projection");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 rejects unknown or non-boolean keep-awake input before baseline access", () => {
  for (const session of [{ keep_awake: "true" }, { keep_awake: true, command: "sleep" }]) {
    const intent = completeIntent();
    intent.session = session;
    const baselines = new Proxy({}, { get() { throw new Error("must not inspect baselines"); } });
    const plan = planRuntimeProjectionV3(intent, { baselines });
    assert.equal(plan.status, "invalid-intent");
    assert.deepEqual(plan.targets, []);
  }
});

test("V3 projects a custom PO display label without changing unrelated calibration", () => {
  const root = fixtureRoot();
  try {
    const intent = completeIntent();
    intent.roles = { po: { display_label: "Produktleitung" } };
    const plan = planRuntimeProjectionV3(intent, { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "ready");
    const calibration = target(plan, ".claude/pipeline.json");
    assert.deepEqual(JSON.parse(calibration.after.bytes), {
      project: "fixture",
      unowned: true,
      humanRoles: { po: { displayLabel: "Produktleitung" } },
    });
    assert.match(calibration.after.bytes, /"project": "fixture"/u);
    assert.match(calibration.after.bytes, /"unowned": true/u);
    assert.ok(calibration.unowned.preserved);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 rejects role-label violations before baseline access", () => {
  for (const displayLabel of ["e\u0301", "\u00A0PO", "<PO>", "PO\\", "\u202EPO", "\uFDD0", "x".repeat(41), "\uD800"]) {
    const intent = completeIntent();
    intent.roles = { po: { display_label: displayLabel } };
    const baselines = new Proxy({}, { get() { throw new Error("must not inspect baselines"); } });
    const plan = planRuntimeProjectionV3(intent, { baselines });
    assert.equal(plan.status, "invalid-intent", displayLabel);
    assert.deepEqual(plan.targets, [], displayLabel);
    assert.equal(plan.diagnostics[0].path, "$.roles.po.display_label", displayLabel);
  }
});

test("V3 rejects unknown human-role keys", () => {
  const intent = completeIntent();
  intent.roles = { po: { display_label: "PO", actor: "po" } };
  const plan = planRuntimeProjectionV3(intent, { baselines: {} });
  assert.equal(plan.status, "invalid-intent");
  assert.ok(plan.diagnostics.some((entry) => entry.path === "$.roles.po.actor" && entry.code === "additional_property"));
});

test("V3 rejects invalid intent before baseline access", () => {
  const intent = completeIntent();
  intent.routing.duties.advisory.eligibility.mini = "required";
  const baselines = new Proxy({}, { get() { throw new Error("must not inspect baselines"); } });
  const plan = planRuntimeProjectionV3(intent, { baselines });
  assert.equal(plan.status, "invalid-intent");
  assert.deepEqual(plan.targets, []);
});

test("V3 rejects a caller-modified owned-key boundary", () => {
  const manifest = loadRuntimeProjectionV3OwnedKeys();
  manifest.targets.find((entry) => entry.path === ".claude/pipeline.yaml").bindings.push({ targetKey: "advisor_mini", kind: "advisory-profile", profileId: "mini" });
  const baselines = new Proxy({}, { get() { throw new Error("must not inspect baselines"); } });
  const plan = planRuntimeProjectionV3(completeIntent(), { baselines, ownedKeyManifest: manifest });
  assert.equal(plan.status, "invalid-manifest");
  assert.deepEqual(plan.targets, []);
});

test("V3 CLI redacts target bytes by default and never writes", () => {
  const root = fixtureRoot();
  try {
    const intentPath = join(root, "pipeline.user.v3.json");
    writeFileSync(intentPath, `${JSON.stringify(completeIntent())}\n`);
    const before = readFileSync(join(root, ".claude/pipeline.yaml"), "utf8");
    let output = "";
    const status = planRuntimeProjectionV3Cli(["--intent", intentPath, "--root", root], { write: (chunk) => { output += chunk; } });
    assert.equal(status, 0);
    const plan = JSON.parse(output);
    assert.ok(plan.targets.every((entry) => !Object.hasOwn(entry.after, "bytes")));
    assert.equal(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 malformed owned runtime baseline fails closed", () => {
  const root = fixtureRoot();
  try {
    writeFileSync(join(root, ".claude/pipeline.yaml"), `${PREFIX}modelRouting: invalid\n${SUFFIX}`);
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "invalid-baseline");
    assert.deepEqual(plan.targets, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 baseline reader shares the V2 physical containment contract and preserves a missing valid target", () => {
  const root = fixtureRoot();
  try {
    unlinkSync(join(root, ".claude/pipeline.json"));
    const baselines = readRuntimeProjectionV3Baselines(root);
    assert.equal(baselines[".claude/pipeline.json"].status, "absent");
    assert.equal(baselines[".claude/pipeline.yaml"].status, "present");
    assert.equal(baselines[".codex/config.toml"].status, "present");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 missing or duplicate owned language scalar fails closed", () => {
  for (const language of ["language:\n  other: exact\n", "language:\n  human_facing: en\n  human_facing: de\n"]) {
    const root = fixtureRoot();
    try {
      writeFileSync(join(root, ".claude/pipeline.yaml"), `${language}customBefore: exact\n${OWNED}${LEGACY_RUNNER_ROUTES}${SUFFIX}`);
      const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
      assert.equal(plan.status, "invalid-baseline");
      assert.deepEqual(plan.targets, []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

// ---------------------------------------------------------------------------
// F4 (Critic review CLAUDE-RUNNER-01, round 2): the committed owned-key
// manifest is resolved LAZILY, so importing this module never touches disk.
//
// The manifest used to be read, parsed and frozen at module scope. A missing,
// unreadable, or malformed `config/runtime-projection-v3-owned-keys.json`
// therefore threw during ES-module evaluation -- merely IMPORTING this file
// crashed, before any function in any importer could run. The fail-closed
// admission hooks import it, and node's exit 1 is "allow + config warning"
// under `hooks/hooks.json`, so a config fault DISARMED the gate. The probe
// below spawns a real child process against a staged plugin copy, because an
// import-time side effect can only be observed at real module-evaluation time.
// ---------------------------------------------------------------------------

const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));
const OWNED_KEYS_RELATIVE = join("config", "runtime-projection-v3-owned-keys.json");

const LOAD_SAFETY_PROBE = `
const observed = { importFailure: null, planFailure: null, baselineFailure: null };
let module = null;
try {
  module = await import("./lib/runtime-projection-v3.mjs");
} catch (error) {
  observed.importFailure = String(error?.message ?? error);
}
if (module) {
  try {
    module.planRuntimeProjectionV3({ schema: "pipeline.user.v3" });
    observed.planFailure = false;
  } catch (error) {
    observed.planFailure = String(error?.message ?? error);
  }
  try {
    module.readRuntimeProjectionV3Baselines(process.argv[2]);
    observed.baselineFailure = false;
  } catch (error) {
    observed.baselineFailure = String(error?.message ?? error);
  }
}
process.stdout.write(JSON.stringify(observed));
`;

/** Stage a self-contained plugin copy, optionally breaking the shipped manifest. */
function probeStagedManifest(breakManifest) {
  const stage = mkdtempSync(join(tmpdir(), "runtime-projection-v3-load-"));
  const fixture = fixtureRoot();
  try {
    const withoutTests = (source) => !source.endsWith(".test.mjs");
    for (const directory of ["config", "lib", "scripts"]) {
      cpSync(join(PLUGIN_ROOT, directory), join(stage, directory), { recursive: true, filter: withoutTests });
    }
    breakManifest(join(stage, OWNED_KEYS_RELATIVE));
    const probe = join(stage, "load-safety-probe.mjs");
    writeFileSync(probe, LOAD_SAFETY_PROBE);
    const run = spawnSync(process.execPath, [probe, fixture], { encoding: "utf8", timeout: 120_000 });
    assert.equal(run.error, undefined, String(run.error));
    assert.equal(run.status, 0, `probe exited ${run.status}: ${run.stderr}`);
    return JSON.parse(run.stdout);
  } finally {
    rmSync(stage, { recursive: true, force: true });
    rmSync(fixture, { recursive: true, force: true });
  }
}

test("importing the V3 projector never reads the owned-key manifest from disk", () => {
  // Control: with the shipped manifest intact the very same probe imports AND
  // completes both calls, so a reported failure below is the manifest fault
  // and not an unrelated staging defect.
  const intact = probeStagedManifest(() => {});
  assert.equal(intact.importFailure, null);
  assert.equal(intact.planFailure, false);
  assert.equal(intact.baselineFailure, false);

  for (const [name, breakManifest] of [
    ["absent", (path) => unlinkSync(path)],
    ["invalid-json", (path) => writeFileSync(path, "{ \"schema\": \n")],
  ]) {
    const observed = probeStagedManifest(breakManifest);
    assert.equal(observed.importFailure, null, `${name}: import must not throw`);
    assert.equal(typeof observed.planFailure, "string", `${name}: planRuntimeProjectionV3 must surface the fault`);
    assert.equal(typeof observed.baselineFailure, "string", `${name}: readRuntimeProjectionV3Baselines must surface the fault`);
  }
});

test("the committed owned-key manifest default parameter resolves at call time", () => {
  const root = fixtureRoot();
  try {
    const baselines = readRuntimeProjectionV3Baselines(root);
    // The default expression is `frozenOwnedKeys().manifest`; JS evaluates it
    // per call, so omitting the option must equal passing the committed
    // manifest explicitly -- byte for byte, diagnostics included.
    const byDefault = planRuntimeProjectionV3(completeIntent(), { source: "fixture", baselines });
    const explicit = planRuntimeProjectionV3(completeIntent(), {
      source: "fixture",
      baselines,
      ownedKeyManifest: loadRuntimeProjectionV3OwnedKeys(),
    });
    assert.equal(byDefault.status, "ready");
    assert.deepEqual(explicit, byDefault);
    assert.equal(byDefault.ownedKeyManifest.schema, loadRuntimeProjectionV3OwnedKeys().schema);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// ADR-0054 step 3: the compiler keeps the neutral authority tier
// (`project/pipeline.yaml`/`project/pipeline.json`) in sync with whatever it
// already owns at the legacy tier, but only once that neutral tier exists --
// `project-authority.mjs`'s migration remains the sole creator of it.
// ---------------------------------------------------------------------------

test("V3 owned-key manifest declares the neutral authority mirrors additively", () => {
  const manifest = loadRuntimeProjectionV3OwnedKeys();
  assert.deepEqual(manifest.neutralAuthorityMirrors.map((entry) => entry.path).sort(), ["project/pipeline.json", "project/pipeline.yaml"]);
  const yamlMirror = manifest.neutralAuthorityMirrors.find((entry) => entry.path === "project/pipeline.yaml");
  assert.equal(yamlMirror.mirrorOf, ".claude/pipeline.yaml");
  const jsonMirror = manifest.neutralAuthorityMirrors.find((entry) => entry.path === "project/pipeline.json");
  assert.equal(jsonMirror.mirrorOf, ".claude/pipeline.json");
  // Every existing consumer of loadRuntimeProjectionV3OwnedKeys() (guard hooks,
  // onboarding, private-overlay runtime, project-reset) reads ONLY `.targets`;
  // this additive field must never leak into that fixed, unconditional set.
  assert.equal(manifest.targets.some((entry) => entry.path.startsWith("project/")), false);
});

test("V3 plan has no neutral authority mirror targets when project/* does not exist", () => {
  const root = fixtureRoot();
  try {
    const baselines = readRuntimeProjectionV3Baselines(root);
    assert.equal(baselines["project/pipeline.yaml"].status, "absent");
    assert.equal(baselines["project/pipeline.json"].status, "absent");
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines });
    assert.equal(plan.status, "ready");
    assert.equal(target(plan, "project/pipeline.yaml"), undefined);
    assert.equal(target(plan, "project/pipeline.json"), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 keeps an existing neutral authority mirror synced while preserving tier-local unowned content", () => {
  const root = fixtureRoot();
  try {
    writeNeutralMirror(root);
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "ready");

    const neutralManifest = target(plan, "project/pipeline.yaml");
    assert.ok(neutralManifest, "project/pipeline.yaml must be projected once it exists");
    assert.equal(neutralManifest.changed, true);
    assert.match(neutralManifest.after.bytes, /onlyAtNeutralTier: true/u, "tier-local unowned bytes at the neutral tier must survive");
    assert.match(neutralManifest.after.bytes, /elephant_epic_design/u, "the same compiler-owned routing is projected at the neutral tier");
    const claudeManifest = target(plan, ".claude/pipeline.yaml");
    assert.notEqual(
      neutralManifest.after.bytes,
      claudeManifest.after.bytes,
      "the two tiers keep their own distinct unowned bytes -- this is a per-tier owned-key sync, never a byte copy",
    );

    const neutralCalibration = target(plan, "project/pipeline.json");
    assert.ok(neutralCalibration, "project/pipeline.json must be projected once it exists");
    const parsed = JSON.parse(neutralCalibration.after.bytes);
    assert.equal(parsed.pipelineUpdateChannel, "alpha", "a neutral-only key (this repo's real defect) must survive the sync");
    assert.equal(parsed.unowned, true);
    assert.deepEqual(parsed.humanRoles, { po: { displayLabel: "PO" } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("V3 neutral authority mirror is a no-change plan once it already matches", () => {
  const root = fixtureRoot();
  try {
    writeNeutralMirror(root);
    const first = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    const projected = Object.fromEntries(first.targets.map((entry) => [entry.path, { status: "present", bytes: entry.after.bytes }]));
    const second = planRuntimeProjectionV3(completeIntent(), { baselines: projected });
    assert.equal(second.status, "ready");
    assert.equal(target(second, "project/pipeline.yaml").changed, false);
    assert.equal(target(second, "project/pipeline.json").changed, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("applyRuntimeProjectionV3NeutralMirrors writes only a changed, already-existing mirror and verifies the readback", () => {
  const root = fixtureRoot();
  try {
    writeNeutralMirror(root);
    const beforeClaudeYaml = readFileSync(join(root, ".claude/pipeline.yaml"), "utf8");
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    const result = applyRuntimeProjectionV3NeutralMirrors(plan, { rootDir: root });
    assert.equal(result.status, "applied");
    assert.deepEqual(result.applied.sort(), ["project/pipeline.json", "project/pipeline.yaml"]);
    assert.equal(readFileSync(join(root, "project/pipeline.yaml"), "utf8"), target(plan, "project/pipeline.yaml").after.bytes);
    const written = JSON.parse(readFileSync(join(root, "project/pipeline.json"), "utf8"));
    assert.equal(written.pipelineUpdateChannel, "alpha");
    assert.deepEqual(written.humanRoles, { po: { displayLabel: "PO" } });
    // Never touches the legacy tier: that remains runner-profile-migration-v3.mjs's job.
    assert.equal(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), beforeClaudeYaml);

    // Idempotent: re-planning against the just-written bytes and re-applying is a no-op.
    const second = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    const secondResult = applyRuntimeProjectionV3NeutralMirrors(second, { rootDir: root });
    assert.equal(secondResult.status, "applied");
    assert.deepEqual(secondResult.applied, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("applyRuntimeProjectionV3NeutralMirrors never creates project/* from nothing", () => {
  const root = fixtureRoot();
  try {
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    const result = applyRuntimeProjectionV3NeutralMirrors(plan, { rootDir: root });
    assert.equal(result.status, "applied");
    assert.deepEqual(result.applied, []);
    assert.equal(existsSync(join(root, "project")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("applyRuntimeProjectionV3NeutralMirrors refuses a mirror target that changed on disk since planning", () => {
  const root = fixtureRoot();
  try {
    writeNeutralMirror(root);
    const plan = planRuntimeProjectionV3(completeIntent(), { baselines: readRuntimeProjectionV3Baselines(root) });
    writeFileSync(join(root, "project/pipeline.yaml"), "concurrent-edit: true\n");
    assert.throws(() => applyRuntimeProjectionV3NeutralMirrors(plan, { rootDir: root }), /changed since planning/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("applyRuntimeProjectionV3NeutralMirrors reports not-ready for a non-ready plan without touching disk", () => {
  const root = fixtureRoot();
  try {
    writeNeutralMirror(root);
    const before = readFileSync(join(root, "project/pipeline.yaml"), "utf8");
    const result = applyRuntimeProjectionV3NeutralMirrors({ status: "invalid-intent", targets: [] }, { rootDir: root });
    assert.equal(result.status, "not-ready");
    assert.deepEqual(result.applied, []);
    assert.equal(readFileSync(join(root, "project/pipeline.yaml"), "utf8"), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C23 (draft ADR "a project's pipeline.user.yaml owns its routing", AC-108): a Claude selector outside the native alias catalog is valid
// project configuration, so the plan projects it as given instead of stopping with invalid-baseline.
test("C23 a Claude selector that is not in the native alias catalog plans a projection of the value as given", () => {
  const root = fixtureRoot();
  try {
    const intent = completeIntent();
    intent.routing.profiles.epic.design_phase.claude.selector = { kind: "model-id", value: "claude-opus-5" };
    const plan = planRuntimeProjectionV3(intent, { baselines: readRuntimeProjectionV3Baselines(root) });
    assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
    const claude = target(plan, ".claude/pipeline.yaml");
    assert.match(claude.after.bytes, /elephant_epic_design:\n    model: claude-opus-5\n/u);
    assert.match(claude.after.bytes, /Claude aliases: haiku, opus, sonnet;/u, "the catalog comment still lists the native aliases");
    // The catalog aliases keep projecting through the catalog.
    assert.match(claude.after.bytes, /advisor_epic:\n    model: opus\n/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// C68-D15 (closest accepted criterion AC-146; PO tile 2026-11-27): `browser-verifier` gets a Codex custom agent with a workspace-write sandbox.
// The fixed owned sandbox value is per role: the Critics stay read-only, only this role writes (its one report), and the table moved out of this
// module into lib/codex-custom-agents.mjs without a behaviour change.
const BV_PATH = ".codex/agents/browser-verifier.toml";
const BV_SANDBOX_LINE = 'sandbox_mode = "workspace-write"';
const BV_SENTENCE = "On Codex the browser-verifier's report-only write is held by this role contract only, not by a per-call guard, so it is weaker than on Claude and Antigravity.";
const D15_LIB = fileURLToPath(new URL(".", import.meta.url));
const customAgents = await import("./codex-custom-agents.mjs").catch((error) => ({ importError: error.message }));
const { hasCodexExistingGitControlMount } = await import("./codex-host-layout.mjs");

test("C68-D15 the Codex custom-agent table lives in codex-custom-agents.mjs and this module re-exports the same objects", () => {
  assert.equal(customAgents.importError, undefined, customAgents.importError);
  assert.equal(customAgents.CODEX_CUSTOM_AGENT_METADATA, CODEX_CUSTOM_AGENT_METADATA);
  assert.equal(customAgents.codexCustomAgentSeed, codexCustomAgentSeed);
  assert.doesNotMatch(readFileSync(join(D15_LIB, "runtime-projection-v3.mjs"), "utf8"), /Briefed scoped implementor/u, "the table text is no longer defined here");
});

test("C68-D15 the browser-verifier seed is workspace-write and states the Codex role-contract-only limit; the others keep their sandbox", () => {
  const lines = codexCustomAgentSeed("browser-verifier").split("\n");
  assert.equal(lines.at(-2), BV_SANDBOX_LINE);
  assert.match(lines.at(-3), /^developer_instructions = /u);
  assert.match(codexCustomAgentSeed("browser-verifier"), /^name = "browser-verifier"\n/u);
  assert.ok(codexCustomAgentSeed("browser-verifier").includes(BV_SENTENCE), "the instructions carry the sentence");
  for (const role of ["critic", "critic-high-risk"]) assert.match(codexCustomAgentSeed(role), /\nsandbox_mode = "read-only"\n$/u, role);
  assert.doesNotMatch(codexCustomAgentSeed("implementor"), /sandbox_mode/u);
  const entry = loadRuntimeProjectionV3OwnedKeys().targets.find((item) => item.path === BV_PATH);
  assert.ok(entry, "the owned-key manifest names the browser-verifier agent");
  assert.equal(entry.projection, "codex-custom-agent-v3");
  assert.deepEqual(entry.ownedKeys, ["model", "model_reasoning_effort", "sandbox_mode"]);
  assert.deepEqual(entry.cell, { kind: "duty", dutyId: "read" });
});

test("C68-D15 the plan projects browser-verifier workspace-write from the read duty, re-projects a hand edit, and leaves the Critics read-only", () => {
  const root = fixtureRoot();
  try {
    const absent = planNoThrow(root);
    const duty = registry.duties.read.codex;
    const fresh = target(absent, BV_PATH);
    assert.ok(fresh, "an absent file is planned as a first-time addition");
    assert.equal(fresh.before.status, "absent");
    assert.equal(fresh.after.bytes, codexCustomAgentSeed("browser-verifier").replace('model = ""', `model = "${duty.selector.value}"`).replace('model_reasoning_effort = ""', `model_reasoning_effort = "${duty.effort}"`));
    assert.deepEqual(fresh.route.cell, { kind: "duty", dutyId: "read" });
    for (const path of CRITIC_PATHS) assert.match(target(absent, path).after.bytes, /^sandbox_mode = "read-only"$/mu, path);
    // A hand-edited read-only value (the old global fixed value) is re-projected to the role's own value; a Critic hand-edited to workspace-write goes back.
    writeFileSync(join(root, BV_PATH), 'model = "old"\nmodel_reasoning_effort = "low"\nsandbox_mode = "read-only"\nname = "browser-verifier"\n');
    writeFileSync(join(root, CRITIC_PATHS[0]), 'model = "old"\nmodel_reasoning_effort = "low"\nsandbox_mode = "workspace-write"\n');
    const edited = planNoThrow(root);
    assert.match(target(edited, BV_PATH).after.bytes, /^sandbox_mode = "workspace-write"$/mu);
    assert.doesNotMatch(target(edited, BV_PATH).after.bytes, /read-only/u);
    assert.match(target(edited, CRITIC_PATHS[0]).after.bytes, /^sandbox_mode = "read-only"$/mu);
    // A file that predates the key gets it inserted, and a second plan from the planned bytes is a no-change plan.
    writeFileSync(join(root, BV_PATH), 'model = "old"\nmodel_reasoning_effort = "low"\nname = "browser-verifier"\n[metadata]\nx = 1\n');
    const inserted = target(planNoThrow(root), BV_PATH);
    assert.match(inserted.after.bytes, /name = "browser-verifier"\nsandbox_mode = "workspace-write"\n\[metadata\]\n/u);
    writeFileSync(join(root, BV_PATH), inserted.after.bytes);
    assert.equal(target(planNoThrow(root), BV_PATH).changed, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C68-D15 the baseline reader reads the browser-verifier file, present or absent, and a caller that predates it still plans", () => {
  const root = fixtureRoot();
  try {
    assert.equal(readRuntimeProjectionV3Baselines(root)[BV_PATH].status, "absent");
    writeFileSync(join(root, BV_PATH), codexCustomAgentSeed("browser-verifier"));
    assert.equal(readRuntimeProjectionV3Baselines(root)[BV_PATH].status, "present");
    const withoutKey = { ...readRuntimeProjectionV3Baselines(root) };
    delete withoutKey[BV_PATH];
    assert.equal(planRuntimeProjectionV3(completeIntent(), { baselines: withoutKey }).status, "ready");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C68-D15 the Codex host layout recognises the four-file profile set of an older project and the five-file set, and nothing else", () => {
  const four = ["consult-advisor.toml", "critic-high-risk.toml", "critic.toml", "implementor.toml"];
  const layout = (names) => {
    const root = mkdtempSync(join(tmpdir(), "codex-layout-d15-"));
    mkdirSync(join(root, ".codex", "agents"), { recursive: true });
    writeFileSync(join(root, ".codex", "config.toml"), "");
    for (const name of names) writeFileSync(join(root, ".codex", "agents", name), "");
    mkdirSync(join(root, ".git", "objects"), { recursive: true });
    mkdirSync(join(root, ".git", "refs"));
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    writeFileSync(join(root, ".git", "config"), "");
    return root;
  };
  const readOnlyGit = { access: () => { throw new Error("read-only"); } };
  const cases = [[four, true], [[...four, "browser-verifier.toml"], true], [["critic.toml", "implementor.toml"], false], [[...four, "browser-verifier.toml", "extra.toml"], false]];
  for (const [names, expected] of cases) {
    const root = layout(names);
    try { assert.equal(hasCodexExistingGitControlMount(root, readOnlyGit), expected, names.join(",")); }
    finally { rmSync(root, { recursive: true, force: true }); }
  }
});

test("C68-D15 the role definition and both template copies say the Codex write is held by the role contract only; the copies stay byte-identical", () => {
  const agent = readFileSync(join(D15_LIB, "..", "agents", "browser-verifier.md"), "utf8");
  const pluginTemplate = readFileSync(join(D15_LIB, "..", "templates", "prompts", "browser-verifier.md"), "utf8");
  const repoTemplate = readFileSync(join(D15_LIB, "..", "..", "..", "templates", "prompts", "browser-verifier.md"), "utf8");
  assert.equal(pluginTemplate, repoTemplate, "the two template copies are byte-identical");
  for (const [name, text] of [["agent", agent.split("\n---\n").slice(1).join("\n---\n")], ["plugin template", pluginTemplate], ["repo template", repoTemplate]]) {
    assert.ok(text.includes(BV_SENTENCE), `${name} carries the sentence`);
  }
  for (const [name, text] of [["agent", agent], ["template", pluginTemplate]]) {
    assert.doesNotMatch(text, /no Codex custom-agent\s+definition is projected|Codex projects no\s+custom agent/u, `${name}: the Codex UNAVAILABLE statement is gone`);
  }
});

console.log(`\n${passed}/${passed + failures.length} tests passed.`);
if (failures.length > 0) {
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
