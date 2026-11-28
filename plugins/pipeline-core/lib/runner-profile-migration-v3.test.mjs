#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, devNull } from "node:os";
import { dirname, join } from "node:path";

import { gateConfig } from "./manifest.mjs";
import {
  applyProjectOnboardingLifecycleV4,
  applyProjectOnboardingV3,
  freshManifestBytes,
  planProjectOnboardingLifecycleV4,
  planProjectOnboardingV3,
} from "./project-onboarding-v3.mjs";
import {
  applyPendingTransactionRecoveryV3,
  applyRunnerProfileMigrationV3,
  authorizePendingTransactionRecoveryV3,
  inspectRunnerProfileMigrationV3,
  planPendingTransactionRecoveryV3,
  planRunnerProfileMigrationV3,
} from "./runner-profile-migration-v3.mjs";
import * as migrationV3Module from "./runner-profile-migration-v3.mjs";
import { loadRunnerProfilesV2Registry } from "./runner-profiles-v2.mjs";
import { CORE_OWNED_V3_SURFACES, RUNNER_PROFILES_V3_REGISTRY_SHA256, loadRunnerProfilesV3Registry, validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { loadRuntimeProjectionV3OwnedKeys } from "./runtime-projection-v3.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { main as migrationCli } from "../scripts/runner-profile-migration-v3.mjs";
import { main as v3BootstrapAuthorityCli, validateV3BootstrapAuthority } from "../scripts/v3-bootstrap-authority.mjs";
import { buildDefaultAnswers, renderPipelineYaml, renderUserYaml } from "../../../setup.mjs";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";

const runtimePaths = loadRuntimeProjectionV3OwnedKeys().targets.map((target) => target.path);

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function scalar(value) {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean" || Number.isInteger(value)) return String(value);
  throw new Error("unsupported fixture scalar");
}
function yaml(value, indent = "") {
  return Object.entries(value).map(([key, child]) => {
    if (Array.isArray(child)) return `${indent}${key}:\n${child.map((item) => (item && typeof item === "object") ? `${indent}  -\n${yaml(item, `${indent}    `)}` : `${indent}  - ${scalar(item)}\n`).join("")}`;
    if (child && typeof child === "object") return `${indent}${key}:\n${yaml(child, `${indent}  `)}`;
    return `${indent}${key}: ${scalar(child)}\n`;
  }).join("");
}
function v2Intent() {
  const registry = loadRunnerProfilesV2Registry();
  return {
    schema: "pipeline.user.v2",
    language: { human_facing: "de", agent_facing: "en" },
    agent_runtime: "other",
    runners: { enabled: ["claude", "codex"], default: "claude" },
    routing: { profiles: clone(registry.profiles), duties: clone(registry.duties) },
    usage: { common_projection: "pipeline.runner-usage.v1", raw_persistence: "none" },
    autonomy: { push_policy: "gated", branch_model: "feature-branch", wip_limit: 1 },
    gates: { dev_plan: "blocking", push: "blocking", security: "warn", claude_md_max_lines: 300 },
  };
}
function v3Intent() {
  const registry = loadRunnerProfilesV3Registry();
  const v2 = v2Intent();
  return { ...v2, schema: "pipeline.user.v3", routing: { profiles: clone(registry.profiles), duties: clone(registry.duties) }, critic_export: clone(registry.criticExportPolicy) };
}
function publicLegacyIntent() {
  const route = (model, effort) => ({ model, effort });
  return {
    setup: { intent: "unconfigured" },
    language: { human_facing: "en", agent_facing: "en" },
    agent_runtime: "claude-code",
    worktypes: {
      design: { design_phase: route("opus", "high"), execution_phase: route("opus", "high"), advisor: "off" },
      feature: { design_phase: route("opus", "high"), execution_phase: route("sonnet", "high"), advisor: "opus" },
      mini: { design_phase: route("sonnet", "high"), execution_phase: route("sonnet", "high"), advisor: "opus" },
    },
    models: {
      implement: route("sonnet", "medium"), mechanic: route("haiku", "medium"),
      deep: route("sonnet", "xhigh"), review: route("sonnet", "max"),
    },
    autonomy: { push_policy: "gated", branch_model: "feature-branch", wip_limit: 1 },
    gates: { dev_plan: "blocking", push: "blocking", security: "blocking", claude_md_max_lines: 200 },
  };
}
function write(root, path, content) { const target = join(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, content); }
function fixture(source, { omitCodex = false, omitRuntime = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "runner-profile-v3-test-"));
  const baselines = {
    ".claude/settings.json": "{\n  \"settings-unowned-sentinel\": true\n}\n",
    ".claude/pipeline.json": "{\n  \"project\": \"fixture\",\n  \"calibration-unowned-sentinel\": true\n}\n",
    ".claude/pipeline.yaml": "# pipeline-prefix-sentinel\nlanguage:\n  human_facing: en\nunownedBefore: exact\nmodelRouting:\n  legacy_route:\n    model: legacy\n    effort: low\nrunnerRoutes:\n  worktype_feature_advisor:\n    runner: claude\n  worktype_mini_advisor:\n    runner: claude\nunownedAfter: exact\n",
    ".codex/config.toml": '# config-unowned-sentinel\nprofile = "keep"\n',
    ".codex/agents/implementor.toml": '# implementor-prefix-sentinel\nmodel = "old-implementor"\nmodel_reasoning_effort = "low"\nname = "keep-implementor"\n[metadata]\nmodel = "nested-must-stay"\n',
    ".codex/agents/critic.toml": '# critic-prefix-sentinel\nmodel = "old-critic"\nmodel_reasoning_effort = "medium"\nname = "keep-critic"\n[metadata]\nmodel_reasoning_effort = "nested-must-stay"\n',
    // C21H (AC-108, CGF-03): the second Codex Critic role is an owned runtime target too, restated in place with its own sentinel.
    ".codex/agents/critic-high-risk.toml": '# critic-high-risk-prefix-sentinel\nmodel = "old-critic-high-risk"\nmodel_reasoning_effort = "medium"\nname = "keep-critic-high-risk"\n[metadata]\nmodel_reasoning_effort = "nested-must-stay"\n',
    // C68-D15: the browser-verifier Codex agent is an owned runtime target too (its own workspace-write sandbox), restated in place with its own sentinel.
    ".codex/agents/browser-verifier.toml": '# browser-verifier-prefix-sentinel\nmodel = "old-browser-verifier"\nmodel_reasoning_effort = "low"\nname = "keep-browser-verifier"\nsandbox_mode = "read-only"\n[metadata]\nmodel_reasoning_effort = "nested-must-stay"\n',
    ".codex/agents/consult-advisor.toml": '# advisor-prefix-sentinel\nname = "old-advisor"\nmodel = "old-advisor"\n',
  };
  for (const path of runtimePaths) {
    if ((!omitCodex || !path.startsWith(".codex/")) && !omitRuntime.includes(path)) write(root, path, baselines[path]);
  }
  write(root, "pipeline.user.yaml", source);
  return root;
}

// Exact capability probes: each returns a typed "host limitation: ..." reason when this host cannot do the thing, else null.
function symlinkHostLimitation() {
  const dir = mkdtempSync(join(tmpdir(), "host-probe-"));
  try {
    writeFileSync(join(dir, "file"), "x");
    symlinkSync(join(dir, "file"), join(dir, "link"));
    return null;
  } catch (error) {
    return `host limitation: file symlink creation is refused on this host (${error && error.code})`;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
function readOnlyDirHostLimitation() {
  const dir = mkdtempSync(join(tmpdir(), "host-probe-"));
  const ro = join(dir, "ro");
  try {
    mkdirSync(ro);
    chmodSync(ro, 0o555);
    try {
      writeFileSync(join(ro, "probe"), "x");
    } catch {
      return null;
    }
    return "host limitation: a 0o555 directory still accepts writes on this host (mode bits not enforced)";
  } finally {
    chmodSync(ro, 0o755);
    rmSync(dir, { recursive: true, force: true });
  }
}

const cases = [];
function record(name, run) {
  const id = `RPM${String(cases.length + 1).padStart(2, "0")}`;
  cases.push({ id, name, run });
}

record("legacy migration seeds every absent Claude runtime subset without widening V3 slim initialization", () => {
  const claudeTargets = [".claude/settings.json", ".claude/pipeline.json", ".claude/pipeline.yaml"];
  const subsets = Array.from({ length: (1 << claudeTargets.length) - 1 }, (_, mask) => (
    claudeTargets.filter((_, index) => (mask & (1 << index)) !== 0)
  ));
  const sources = [
    ["v0", () => yaml(publicLegacyIntent())],
    ["v1", () => renderUserYaml(buildDefaultAnswers())],
    ["v2", () => yaml(v2Intent())],
  ];
  for (const [sourceKind, source] of sources) {
    for (const omitted of subsets) {
      const root = fixture(source(), { omitRuntime: omitted });
      try {
        const plan = planRunnerProfileMigrationV3({ rootDir: root });
        assert.equal(plan.status, "ready", `${sourceKind} must plan with ${omitted.join(", ")} absent`);
        assert.equal(plan.sourceKind, sourceKind);
        for (const path of omitted) {
          const target = plan.targets.find((entry) => entry.path === path);
          assert.deepEqual(target.before, { status: "absent", sha256: null, byteLength: 0 });
          assert.equal(existsSync(join(root, path)), false, "plan must remain read-only");
        }
        assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
        for (const path of omitted) assert.equal(existsSync(join(root, path)), true, "activation writes the planned target");
        assert.match(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /session:\n  keep_awake: true\n/u);
      } finally { rmSync(root, { recursive: true, force: true }); }
    }
  }
});

record("legacy first materialization of an absent .claude/pipeline.yaml resolves gates from the single fresh-manifest owner", () => {
  // Regression for backlog/items/2026-08-08-two-manifest-literals-still-bypass-
  // the-single-seed-owner.md (wave-2 investigation, 2026-08-18): a legacy
  // (v0/v1/v2) source whose ".claude/pipeline.yaml" runtime target has never
  // been materialized, and which has not adopted the neutral
  // "project/pipeline.yaml" tier either, is a genuinely reachable branch where
  // a second manifest literal used to actually reach disk (unlike the
  // host-managed-Codex branch, whose ".claude/*" targets are filtered out
  // before writing -- see the "a host-managed-Codex fresh-project apply..."
  // test above). Before this fix, this branch wrote a manifest with NO gates
  // chapter at all.
  const expectedGate = gateConfig(parseYaml(freshManifestBytes()), "dev-plan");
  assert.notEqual(expectedGate, null, "freshManifestBytes() must itself seed a live dev-plan gate");
  const sources = [
    ["v0", () => yaml(publicLegacyIntent())],
    ["v1", () => renderUserYaml(buildDefaultAnswers())],
    ["v2", () => yaml(v2Intent())],
  ];
  for (const [sourceKind, source] of sources) {
    const root = fixture(source(), { omitRuntime: [".claude/pipeline.yaml"] });
    try {
      const plan = planRunnerProfileMigrationV3({ rootDir: root });
      assert.equal(plan.status, "ready", `${sourceKind} must plan with .claude/pipeline.yaml absent`);
      assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
      const written = readFileSync(join(root, ".claude/pipeline.yaml"), "utf8");
      assert.deepEqual(
        gateConfig(parseYaml(written), "dev-plan"),
        expectedGate,
        `${sourceKind} first materialization must resolve the same gate chapter as freshManifestBytes()`,
      );
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});
function snapshot(root) { return Object.fromEntries([...runtimePaths, "pipeline.user.yaml"].map((path) => {
  const target = join(root, path);
  return [path, existsSync(target) ? readFileSync(target, "utf8") : null];
})); }
function durableSnapshot(root) {
  const transaction = join(root, ".pipeline-runner-profile-migration-v3");
  const transactionEntries = existsSync(transaction)
    ? Object.fromEntries(readdirSync(transaction).sort().map((name) => {
      const path = join(transaction, name);
      const info = lstatSync(path);
      return [name, info.isFile() ? readFileSync(path).toString("base64") : `directory:${info.mode}`];
    }))
    : null;
  return {
    targets: snapshot(root),
    transactionEntries,
    codexDirectory: existsSync(join(root, ".codex")),
    codexAgentsDirectory: existsSync(join(root, ".codex/agents")),
  };
}
function previewAck(invocation, acknowledgementId = `ack-${invocation.invocationId}`) {
  return {
    schema: "pipeline.recovery-preview-ack.v1",
    invocationId: invocation.invocationId,
    previewDigest: invocation.previewDigest,
    acknowledgementId,
    delivery: "delivered",
  };
}
function runCli(args) {
  let output = ""; let preview = "";
  const status = migrationCli(args, {
    write: (chunk) => { output += String(chunk); },
    writePreview: (chunk) => { preview += String(chunk); },
  });
  return { status, json: JSON.parse(output), preview: preview ? JSON.parse(preview) : null };
}

record("v2 -> v3 is one-way, digest-only, and old design.advisory cannot disable the advisory duty", () => {
  const source = v2Intent();
  source.routing.profiles.design.advisory.claude = { state: "off", unavailable: "defer", reasonCode: "profile-disabled" };
  const root = fixture(yaml(source));
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v2");
    assert.equal(JSON.stringify(plan).includes("after.bytes"), false);
    assert.equal(JSON.stringify(plan).includes("native-fable"), false, "public plan must not disclose target bytes");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const intent = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.equal(validatePipelineUserV3(intent).ok, true);
    assert.equal(intent.routing.profiles.design, undefined);
    assert.equal(intent.routing.profiles.epic.design_phase.claude.selector.value, "opus");
    assert.equal(intent.routing.duties.advisory.eligibility.epic, "required");
    assert.equal(intent.routing.duties.advisory.claude.adapter, "native-opus");
    assert.equal(intent.routing.duties.advisory.codex.adapter, "host-consult");
    assert.deepEqual(intent.advisor_export, { consent: "approved" });
    assert.deepEqual(validatePipelineUserV3(intent).advisoryExport, { consent: "approved", enabled: true });
    assert.deepEqual(intent.roles, { po: { display_label: "Human" } });
    assert.deepEqual(intent.session, { keep_awake: true });
    assert.deepEqual(JSON.parse(readFileSync(join(root, ".claude/pipeline.json"), "utf8")).humanRoles, { po: { displayLabel: "Human" } });
    assert.match(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /session:\n  keep_awake: true\n/u);
    const noopPlan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(noopPlan.status, "noop");
    assert.equal(noopPlan.changes.length, 0);
    assert.equal(noopPlan.activation?.required, false);
    assert.equal(noopPlan.nextAction, null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("V3 registry refresh preserves each explicit human-approval mode without silently switching chat and signature", () => {
  for (const mode of ["chat", "signature"]) {
    const source = v3Intent();
    source.gates.human_approval = mode;
    source.gates.push_approval = mode;
    source.gates.reconcile_approval = mode;
    source.gates.push_external_ledger = "required";
    source.routing.duties.advisory.claude.fallbacks.pop();
    const root = fixture(yaml(source));
    try {
      const plan = planRunnerProfileMigrationV3({ rootDir: root });
      assert.equal(plan.status, "ready", `${mode} must plan: ${JSON.stringify(plan.diagnostics)}`);
      assert.equal(plan.sourceKind, "v3-refresh");
      assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
      const migrated = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
      assert.equal(validatePipelineUserV3(migrated).ok, true);
      for (const key of ["human_approval", "push_approval", "reconcile_approval"]) {
        assert.equal(migrated.gates[key], mode, `${key} must retain its explicit ${mode} decision`);
      }
      assert.equal(migrated.gates.push_external_ledger, "required");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

record("apply requires explicit activation and an unchanged in-process digest-only plan", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.activation?.required, true);
    assert.equal(plan.nextAction?.kind, "command");
    assert.equal(plan.nextAction?.mutation, true);
    assert.deepEqual(plan.nextAction?.argv?.slice(1), ["apply", "--root", root, "--activate"]);
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root }).status, "activation-required");
    plan.sourceKind = "forged";
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "invalid-plan");
    assert.equal(applyRunnerProfileMigrationV3(JSON.parse(JSON.stringify(plan)), { rootDir: root, activate: true }).status, "invalid-plan");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a V3 authority update refreshes every frozen routing mapping as one registry", () => {
  const source = v3Intent();
  const routes = [
    source.routing.profiles.epic.design_phase.claude,
    source.routing.profiles.epic.execution_phase.claude,
    source.routing.profiles.epic.execution_phase.codex,
    source.routing.profiles.feature.design_phase.codex,
    source.routing.profiles.feature.execution_phase.claude,
    source.routing.profiles.feature.execution_phase.codex,
    source.routing.profiles.mini.design_phase.codex,
    source.routing.profiles.mini.execution_phase.claude,
    source.routing.profiles.mini.execution_phase.codex,
    source.routing.duties.implement.codex,
    source.routing.duties.mechanic.codex,
    source.routing.duties.deep.claude,
    source.routing.duties.deep.codex,
    source.routing.duties.test_author.claude,
    source.routing.duties.test_author.codex,
    source.routing.duties.critic_normal.claude,
    source.routing.duties.critic_normal.codex,
    source.routing.duties.critic_high_risk.claude,
    source.routing.duties.readiness.claude,
    source.routing.duties.readiness.codex,
    source.routing.duties.advisory.codex,
  ];
  for (const route of routes) {
    route.effort = "low";
    if (route.selector?.kind === "model-id") route.selector.value = "gpt-5.6-terra";
  }
  source.routing.duties.advisory.claude.fallbacks.pop();
  const root = fixture(yaml(source));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    assert.deepEqual(inspection.compatibilityDeltas, [{
      name: "closed-v3-routing-registry-refresh",
      path: "routing",
      from: "previous-public-core-registry",
      to: "current-public-core-registry",
    }]);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v3-refresh");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const refreshed = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    const registry = loadRunnerProfilesV3Registry();
    // QG-04 restated (C23, routing is project-owned): the refresh keeps every value the project holds (the low efforts and the
    // changed model ids above) and restores only the advisory duty, whose frozen contract the validator still compares exactly.
    assert.deepEqual(refreshed.routing, { profiles: source.routing.profiles, duties: { ...source.routing.duties, advisory: registry.duties.advisory } });
    assert.doesNotMatch(JSON.stringify(refreshed.routing), /fable/u);
    assert.equal(validatePipelineUserV3(refreshed).ok, true);
    assert.match(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /advisor_epic:\n    model: opus/u);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("v3-refresh initializes a missing advisor target only with explicit opt-in and preserves apply drift protection", () => {
  const source = v3Intent();
  // QG-04 restated (C23, routing is project-owned): a low effort is the project's own value and no longer makes a source stale, so
  // the source is made stale by a missing cell instead; the project's low effort must survive the refresh.
  source.routing.duties.implement.codex.effort = "low";
  delete source.routing.duties.read.claude;
  const root = fixture(yaml(source));
  try {
    const advisor = join(root, ".codex/agents/consult-advisor.toml");
    rmSync(advisor);
    const before = snapshot(root);
    const closed = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(closed.status, "invalid-baseline");
    assert.equal(closed.sourceKind, "v3-refresh");
    const plan = planRunnerProfileMigrationV3({ rootDir: root, initializeMissingRuntimeForSlimV3: true });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v3-refresh");
    const seededAdvisor = plan.targets.find((target) => target.path === ".codex/agents/consult-advisor.toml");
    assert.deepEqual(seededAdvisor.before, { status: "absent", sha256: null, byteLength: 0 });
    assert.ok(plan.targets.filter((target) => target.kind === "runtime").every((target) => runtimePaths.includes(target.path)));
    assert.deepEqual(snapshot(root), before, "plan remains read-only");
    writeFileSync(advisor, "[model]\nmodel = \"drift\"\n");
    assert.notEqual(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    rmSync(advisor);
    const fresh = planRunnerProfileMigrationV3({ rootDir: root, initializeMissingRuntimeForSlimV3: true });
    assert.equal(applyRunnerProfileMigrationV3(fresh, { rootDir: root, activate: true }).status, "applied");
    assert.equal(existsSync(advisor), true);
    assert.equal(parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8")).routing.duties.implement.codex.effort, "low");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("an authority lock and the full V3 registry refresh share one recoverable transaction", () => {
  const source = v3Intent();
  source.routing.duties.implement.codex.effort = "low";
  const root = fixture(yaml(source));
  const lock = (commit) => `${JSON.stringify({
    $schema: "pipeline.core-lock.v1",
    source: { repository: "https://github.com/example/pipeline.git", branch: "main", commit, tree: "b".repeat(40) },
    plugin: { name: "pipeline-core", version: "0.2.0+test", manifest_sha256: "c".repeat(64) },
  })}\n`;
  const oldLock = lock("a".repeat(40));
  const newLock = lock("d".repeat(40));
  write(root, ".agent-pipeline/core.lock.json", oldLock);
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root, authorityLockBytes: newLock });
    assert.equal(plan.status, "ready");
    assert.equal(plan.targets.at(-2).path, ".agent-pipeline/core.lock.json");
    assert.equal(plan.targets.at(-2).kind, "authority-lock");
    assert.equal(plan.targets.at(-1).path, "pipeline.user.yaml");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    assert.equal(readFileSync(join(root, ".agent-pipeline/core.lock.json"), "utf8"), newLock);
    assert.equal(validatePipelineUserV3(parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"))).ok, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root, authorityLockBytes: newLock }).status, "noop");
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root, authorityLockBytes: "{}\n" }).status, "invalid-authority-lock");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("direct APIs preserve a pending journal until an authenticated delivered-preview authorization recovers it", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const before = snapshot(root);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    const applied = applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true, interruptAfterRename: ({ index }) => index === 1 });
    assert.equal(applied.status, "interrupted");
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), true);
    const pending = durableSnapshot(root);
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root }).status, "recovery-required");
    assert.deepEqual(durableSnapshot(root), pending);
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root, recoverPending: true }).status, "recovery-required", "a recovery boolean grants no authority");
    assert.deepEqual(durableSnapshot(root), pending);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "recovery-required");
    assert.deepEqual(durableSnapshot(root), pending);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root, recoverPending: true }).status, "recovery-required", "planning cannot opt into implicit recovery");
    assert.deepEqual(durableSnapshot(root), pending);
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true, recoverPending: true }).status, "apply-failed");
    assert.deepEqual(durableSnapshot(root), pending);
    assert.equal(Object.hasOwn(migrationV3Module, "recoverPendingTransactionV3"), false, "direct recovery bypass is not exported");

    const recoveryPlan = planPendingTransactionRecoveryV3({ rootDir: root });
    assert.equal(recoveryPlan.status, "ready");
    assert.equal(applyPendingTransactionRecoveryV3(recoveryPlan, { rootDir: root, activate: true }).status, "authorization-required", "activation boolean is not a recovery authorization");
    assert.deepEqual(durableSnapshot(root), pending);
    assert.equal(authorizePendingTransactionRecoveryV3(recoveryPlan).status, "preview-required");
    assert.equal(authorizePendingTransactionRecoveryV3(recoveryPlan, { deliverPreview: () => undefined }).status, "preview-failed", "a no-op preview callback cannot authorize recovery");
    assert.deepEqual(durableSnapshot(root), pending);

    let deliveredPreview;
    const authorization = authorizePendingTransactionRecoveryV3(recoveryPlan, {
      deliverPreview: (preview, invocation) => {
        deliveredPreview = preview;
        assert.deepEqual(durableSnapshot(root), pending, "delivery completes before a recovery mutation");
        return previewAck(invocation);
      },
    });
    assert.equal(authorization.status, "authorized");
    assert.equal(deliveredPreview.operation, "recovery");
    assert.equal(applyPendingTransactionRecoveryV3(recoveryPlan, { rootDir: root, authorization }).status, "recovered");
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), false);
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root }).status, "ready");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("stale, wrong-plan, and replayed recovery authorizations fail closed", () => {
  const pendingRoot = () => {
    const root = fixture(yaml(v2Intent()));
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    const interrupted = applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      interruptAfterRename: ({ index }) => index === 1,
    });
    assert.equal(interrupted.status, "interrupted");
    return root;
  };
  const staleRoot = pendingRoot(); const wrongRoot = pendingRoot(); const replayRoot = pendingRoot();
  try {
    const stalePlan = planPendingTransactionRecoveryV3({ rootDir: staleRoot });
    const staleAuthorization = authorizePendingTransactionRecoveryV3(stalePlan, { deliverPreview: (_preview, invocation) => previewAck(invocation, "ack-stale") });
    const staleJournal = join(staleRoot, ".pipeline-runner-profile-migration-v3/journal.json");
    writeFileSync(staleJournal, `${readFileSync(staleJournal, "utf8")} `);
    const staleBytes = durableSnapshot(staleRoot);
    assert.equal(applyPendingTransactionRecoveryV3(stalePlan, {
      rootDir: staleRoot,
      authorization: staleAuthorization,
    }).status, "recovery-failed");
    assert.deepEqual(durableSnapshot(staleRoot), staleBytes, "stale authorization performs no recovery mutation");

    const wrongPlanA = planPendingTransactionRecoveryV3({ rootDir: wrongRoot });
    const wrongAuthorization = authorizePendingTransactionRecoveryV3(wrongPlanA, { deliverPreview: (_preview, invocation) => previewAck(invocation, "ack-wrong") });
    const otherRoot = pendingRoot();
    try {
      const wrongPlanB = planPendingTransactionRecoveryV3({ rootDir: otherRoot });
      const wrongA = durableSnapshot(wrongRoot); const wrongB = durableSnapshot(otherRoot);
      assert.equal(applyPendingTransactionRecoveryV3(wrongPlanB, {
        rootDir: otherRoot,
        authorization: wrongAuthorization,
      }).status, "invalid-authorization");
      assert.deepEqual(durableSnapshot(wrongRoot), wrongA);
      assert.deepEqual(durableSnapshot(otherRoot), wrongB);
    } finally { rmSync(otherRoot, { recursive: true, force: true }); }

    const replayPlan = planPendingTransactionRecoveryV3({ rootDir: replayRoot });
    const replayAuthorization = authorizePendingTransactionRecoveryV3(replayPlan, { deliverPreview: (_preview, invocation) => previewAck(invocation, "ack-replay") });
    assert.equal(applyPendingTransactionRecoveryV3(replayPlan, {
      rootDir: replayRoot,
      authorization: replayAuthorization,
    }).status, "recovered");
    const recovered = durableSnapshot(replayRoot);
    assert.equal(applyPendingTransactionRecoveryV3(replayPlan, {
      rootDir: replayRoot,
      authorization: replayAuthorization,
    }).status, "authorization-required");
    assert.deepEqual(durableSnapshot(replayRoot), recovered, "replayed authorization is single-use and non-mutating");
  } finally {
    rmSync(staleRoot, { recursive: true, force: true });
    rmSync(wrongRoot, { recursive: true, force: true });
    rmSync(replayRoot, { recursive: true, force: true });
  }
});

record("a cached preview acknowledgement cannot authorize a second recovery", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      interruptAfterRename: ({ index }) => index === 1,
    }).status, "interrupted");
    const recoveryPlan = planPendingTransactionRecoveryV3({ rootDir: root });
    assert.equal(recoveryPlan.status, "ready");
    const pending = durableSnapshot(root);

    let cachedAcknowledgement; let firstInvocationId;
    const authorization = authorizePendingTransactionRecoveryV3(recoveryPlan, {
      deliverPreview: (_preview, invocation) => {
        firstInvocationId = invocation.invocationId;
        cachedAcknowledgement = previewAck(invocation, "ack-cached");
        return cachedAcknowledgement;
      },
    });
    assert.equal(authorization.status, "authorized");

    let secondInvocationId;
    const replayed = authorizePendingTransactionRecoveryV3(recoveryPlan, {
      deliverPreview: (_preview, invocation) => {
        secondInvocationId = invocation.invocationId;
        return cachedAcknowledgement;
      },
    });
    assert.notEqual(replayed.status, "authorized", "a cached acknowledgement never earns a fresh authorization");
    assert.equal(replayed.status, "preview-failed");
    assert.notEqual(secondInvocationId, firstInvocationId, "every authorization attempt binds a fresh invocation identity");
    assert.equal(replayed.diagnostics[0].code, "rp-invocation-mismatch");
    assert.deepEqual(durableSnapshot(root), pending, "a rejected preview performs no recovery mutation");
    assert.equal(applyPendingTransactionRecoveryV3(recoveryPlan, {
      rootDir: root,
      authorization: replayed,
    }).status, "authorization-required");
    assert.deepEqual(durableSnapshot(root), pending);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("stale source invalidates a reviewed plan before staging", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    writeFileSync(join(root, "pipeline.user.yaml"), `${readFileSync(join(root, "pipeline.user.yaml"), "utf8")}\n`);
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "apply-failed");
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a handled durable exclusive-commit error rolls every target back", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const before = snapshot(root);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    let stageLinks = 0;
    let injected = false;
    const applied = applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      deps: {
        linkSync: (from, to) => {
          if (String(from).replaceAll("\\", "/").includes(".pipeline-runner-profile-migration-v3/stage-")) {
            stageLinks += 1;
            if (stageLinks === 2 && !injected) { injected = true; throw Object.assign(new Error("injected link failure"), { code: "EIO" }); }
          }
          return linkSync(from, to);
        },
      },
    });
    assert.equal(applied.status, "rolled-back");
    assert.deepEqual(snapshot(root), before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("already-current v3 inspects ready and plans noop", () => {
  const intent = v3Intent();
  intent.advisor_export = { consent: "approved" };
  intent.session = { keep_awake: true };
  const source = yaml(intent);
  const root = fixture(source);
  try {
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root }).sourceKind, "v3");
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.ok(["ready", "noop"].includes(plan.status));
    const applied = applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true });
    assert.ok(["applied", "noop"].includes(applied.status));
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
    assert.equal(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), source);
    assert.match(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /session:\n  keep_awake: true\n/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a newer registry-bound project cannot be downgraded by an older Core refresh", () => {
  const intent = v3Intent();
  intent.core_registry_sha256 = "f".repeat(64);
  const source = yaml(intent);
  const root = fixture(source);
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "invalid-source");
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "invalid-source");
    assert.equal(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), source);
    intent.core_registry_sha256 = RUNNER_PROFILES_V3_REGISTRY_SHA256;
    writeFileSync(join(root, "pipeline.user.yaml"), yaml(intent));
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root }).sourceKind, "v3");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("the exact prior V3 registry upgrades its pure-read duty without weakening unknown-binding denial", () => {
  const intent = v3Intent();
  delete intent.routing.duties.read;
  intent.core_registry_sha256 = "12ec7be9e63630f0c3621761b2efb41f52e94bcd002c431655161befa6864ee5";
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    assert.deepEqual(inspection.compatibilityDeltas.map((delta) => delta.path),
      ["core_registry_sha256", "routing"]);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root }).status, "activation-required");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const upgraded = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.equal(upgraded.core_registry_sha256, RUNNER_PROFILES_V3_REGISTRY_SHA256);
    assert.equal(upgraded.routing.duties.read.codex.selector.value, "gpt-6-luna");
    assert.equal(validatePipelineUserV3(upgraded).ok, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
  const altered = v3Intent();
  delete altered.routing.duties.read;
  altered.routing.duties.implement.codex.selector.value = "unapproved-model";
  altered.core_registry_sha256 = "12ec7be9e63630f0c3621761b2efb41f52e94bcd002c431655161befa6864ee5";
  const alteredRoot = fixture(yaml(altered));
  try {
    // QG-04 restated (C23, routing is project-owned): a model the project names is its own value, not a tampered registry, so the
    // predecessor-bound project is refreshed (the new duty filled) and keeps its model; only an unknown binding stays refused.
    const alteredInspection = inspectRunnerProfileMigrationV3({ rootDir: alteredRoot });
    assert.equal(alteredInspection.status, "ready");
    assert.equal(alteredInspection.sourceKind, "v3-refresh");
  } finally { rmSync(alteredRoot, { recursive: true, force: true }); }
});

// C20 G20-44: every 0.7 candidate shipped registry c1641d49... until G20-43 changed the Antigravity cells. A project bound to that
// known OLDER digest must get the runnable refresh (plan, explicit activation), not a frozen_mapping refusal with no repair; an
// unknown digest keeps the refusal (the downgrade case above).
record("a project bound to a known older shipped registry is refreshed to the current registry, never stranded", () => {
  const OLDER = "c1641d49dc6e651e0ddbd19583322a067a4c8a2031275b94b10e70810bbcf0ac";
  const intent = v3Intent();
  intent.core_registry_sha256 = OLDER;
  // The cells the older registry shipped and G20-43 changed: Antigravity mechanic flash-medium, Critics a pinned model id.
  intent.routing.duties.mechanic.antigravity.effort = "medium";
  intent.routing.duties.mechanic.antigravity.selector = { kind: "model-id", value: "gemini-3.8-flash-medium" };
  intent.routing.duties.critic_normal.antigravity.selector = { kind: "model-id", value: "gemini-3.8-flash-high" };
  intent.routing.duties.critic_high_risk.antigravity.selector = { kind: "model-id", value: "gemini-3.1-pro-high" };
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    if (RUNNER_PROFILES_V3_REGISTRY_SHA256 === OLDER) {
      // Before the registry moves on, that digest IS the current one: nothing to upgrade.
      assert.notEqual(inspection.sourceKind, "invalid-source");
      return;
    }
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    // QG-04 restated (C23, routing is project-owned): the digest binding is upgraded, the project's own cells (the older Antigravity
    // cells above) are valid values and are kept, so no routing delta is recorded.
    assert.deepEqual(inspection.compatibilityDeltas.map((delta) => [delta.name, delta.path]),
      [["known-v3-older-registry-upgrade", "core_registry_sha256"]]);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root }).status, "activation-required");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const upgraded = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.equal(upgraded.core_registry_sha256, RUNNER_PROFILES_V3_REGISTRY_SHA256);
    assert.deepEqual(upgraded.routing, intent.routing);
    assert.equal(validatePipelineUserV3(upgraded).ok, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("historical Public aliases migrate atomically without pre-seeded Codex files or private policy", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    assert.equal(existsSync(join(root, ".codex")), false);
    const inspected = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspected.status, "ready");
    assert.equal(inspected.sourceKind, "v0");
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v0");
    const publicPlan = JSON.stringify(plan);
    assert.equal(publicPlan.includes("after.bytes"), false);
    assert.equal(publicPlan.includes('model = ""'), false);
    const byPath = Object.fromEntries(plan.targets.map((target) => [target.path, target]));
    assert.deepEqual(byPath["pipeline.user.yaml"].preWrite, {
      dataClass: "portable-project-intent",
      logicalTargetRoot: "project-root",
      trackingStatus: "repository-policy-dependent",
      ownerMode: "source-authority",
    });
    assert.deepEqual(byPath[".claude/settings.json"].preWrite, {
      dataClass: "project-runtime-projection",
      logicalTargetRoot: ".claude",
      trackingStatus: "repository-policy-dependent",
      ownerMode: "preserve-only",
    });
    assert.deepEqual(byPath[".claude/pipeline.json"].preWrite, {
      dataClass: "project-runtime-projection",
      logicalTargetRoot: ".claude",
      trackingStatus: "repository-policy-dependent",
      ownerMode: "owned-keys-preserve-unowned",
    });
    assert.deepEqual(byPath[".codex/config.toml"].preWrite, {
      dataClass: "project-runtime-projection",
      logicalTargetRoot: ".codex",
      trackingStatus: "repository-policy-dependent",
      ownerMode: "preserve-only",
    });
    assert.deepEqual(byPath[".codex/agents/implementor.toml"].preWrite, {
      dataClass: "project-runtime-projection",
      logicalTargetRoot: ".codex",
      trackingStatus: "repository-policy-dependent",
      ownerMode: "owned-keys-preserve-unowned",
    });
    assert.ok(plan.targets.every((target) => Object.keys(target.preWrite).sort().join(",") === "dataClass,logicalTargetRoot,ownerMode,trackingStatus"));
    for (const path of [".codex/config.toml", ".codex/agents/implementor.toml", ".codex/agents/critic.toml"]) {
      const target = plan.targets.find((entry) => entry.path === path);
      assert.deepEqual(target.before, { status: "absent", sha256: null, byteLength: 0 });
      assert.equal(target.after.status, "present");
      assert.equal(target.changed, true);
    }
    const applied = applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true });
    assert.equal(applied.status, "applied");
    assert.ok(applied.changes.length > 0);
    assert.ok(applied.changes.every((change) => change.preWrite?.trackingStatus === "repository-policy-dependent"));
    assert.deepEqual(applied.changes.find((change) => change.path === "pipeline.user.yaml").preWrite, byPath["pipeline.user.yaml"].preWrite);
    const intent = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.equal(validatePipelineUserV3(intent).ok, true);
    assert.deepEqual(intent.session, { keep_awake: true });
    assert.equal(readFileSync(join(root, ".codex/config.toml"), "utf8"), "");
    const generated = [
      readFileSync(join(root, ".codex/config.toml"), "utf8"),
      readFileSync(join(root, ".codex/agents/implementor.toml"), "utf8"),
      readFileSync(join(root, ".codex/agents/critic.toml"), "utf8"),
    ].join("\n");
    assert.doesNotMatch(generated, /private|provider|communication|human_facing|display_label|keep_awake/iu);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("Issue #58 V0 consumers reach a read-only V3 bootstrap authority without root setup.mjs", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  const gitCommonDir = join(root, ".git");
  const authorityDeps = {
    spawnSync(command, args) {
      if (command === "git"
        && args[0] === "rev-parse"
        && args[1] === "--path-format=absolute"
        && args[2] === "--git-common-dir") {
        return { status: 0, stdout: `${gitCommonDir}\n`, stderr: "" };
      }
      return { status: 1, stdout: "", stderr: "unexpected Git authority probe" };
    },
  };
  try {
    mkdirSync(gitCommonDir);
    writeFileSync(
      join(root, ".claude/pipeline.yaml"),
      renderPipelineYaml(buildDefaultAnswers(), "issue-58-valid-manifest"),
    );
    assert.equal(existsSync(join(root, "setup.mjs")), false, "fixture must not provide a consumer setup entrypoint");
    const inspection = runCli(["inspect", "--root", root]);
    assert.equal(inspection.status, 0);
    assert.equal(inspection.json.status, "ready");
    assert.equal(inspection.json.sourceKind, "v0");

    const plan = runCli(["plan", "--root", root, "--initialize-missing-runtime"]);
    assert.equal(plan.status, 0);
    assert.equal(plan.json.status, "ready");
    assert.equal(plan.json.sourceKind, "v0");
    const applied = runCli(["apply", "--root", root, "--initialize-missing-runtime", "--activate"]);
    assert.equal(applied.status, 0);
    assert.equal(applied.json.status, "applied");
    assert.equal(existsSync(join(root, "setup.mjs")), false, "migration must not create a consumer setup entrypoint");

    const beforeReadback = snapshot(root);
    const authority = validateV3BootstrapAuthority({ rootDir: root, deps: authorityDeps });
    assert.equal(authority.status, "projection-current", JSON.stringify(authority));
    assert.equal(authority.sourceKind, "v3");
    assert.equal(authority.runtimeProjection, "noop");
    assert.equal(authority.runtimeReadback, "absent");
    assert.deepEqual(snapshot(root), beforeReadback, "authority readback must not write consumer files");
    let authorityOutput = "";
    assert.equal(v3BootstrapAuthorityCli(["--root", root], {
      write: (chunk) => { authorityOutput += String(chunk); },
      deps: authorityDeps,
    }), 0);
    assert.equal(JSON.parse(authorityOutput).status, "ready");
    assert.equal(JSON.parse(authorityOutput).runtimeReadback, "not-applicable");
    const followUp = runCli(["plan", "--root", root]);
    assert.equal(followUp.status, 0);
    assert.equal(followUp.json.status, "noop");
    assert.equal(followUp.json.sourceKind, "v3");

    const driftPath = join(root, ".codex/agents/implementor.toml");
    writeFileSync(driftPath, readFileSync(driftPath, "utf8").replace(/^model = .*$/mu, 'model = "drift"'));
    const driftBeforeReadback = snapshot(root);
    const drift = validateV3BootstrapAuthority({ rootDir: root, deps: authorityDeps });
    assert.equal(drift.status, "rejected");
    assert.equal(drift.diagnostics[0].code, "v3_runtime_drift");
    assert.deepEqual(snapshot(root), driftBeforeReadback, "rejected authority readback must not repair drift");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("accepted v1 and v2 inputs share the same legacy-only absent-Codex addition contract", () => {
  for (const [sourceKind, source] of [
    ["v1", renderUserYaml(buildDefaultAnswers())],
    ["v2", yaml(v2Intent())],
  ]) {
    const root = fixture(source, { omitCodex: true });
    try {
      const plan = planRunnerProfileMigrationV3({ rootDir: root });
      assert.equal(plan.status, "ready");
      assert.equal(plan.sourceKind, sourceKind);
      assert.ok(plan.targets.filter((target) => target.before.status === "absent").every((target) => target.path.startsWith(".codex/")));
      assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
      assert.equal(parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8")).session.keep_awake, true);
      assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

record("legacy additions roll back files and created directories after interruption", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    const before = snapshot(root);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    const applied = applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      interruptAfterRename: ({ target }) => target === ".codex/agents/critic.toml",
    });
    assert.equal(applied.status, "interrupted");
    assert.equal(existsSync(join(root, ".codex")), true);
    const recoveryPlan = planPendingTransactionRecoveryV3({ rootDir: root });
    const authorization = authorizePendingTransactionRecoveryV3(recoveryPlan, { deliverPreview: (_preview, invocation) => previewAck(invocation, "ack-legacy") });
    assert.equal(applyPendingTransactionRecoveryV3(recoveryPlan, { rootDir: root, authorization }).status, "recovered");
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root }).status, "ready");
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, ".codex")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a stale legacy-addition plan cannot overwrite a newly appeared Codex target", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    const before = snapshot(root);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    write(root, ".codex/config.toml", 'profile = "external-owner"\n');
    const applied = applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true });
    assert.equal(applied.status, "apply-failed");
    assert.equal(readFileSync(join(root, ".codex/config.toml"), "utf8"), 'profile = "external-owner"\n');
    for (const path of runtimePaths.filter((entry) => entry !== ".codex/config.toml")) {
      assert.equal(snapshot(root)[path], before[path]);
    }
    assert.equal(snapshot(root)["pipeline.user.yaml"], before["pipeline.user.yaml"]);
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a parent appearing after prepare remains external and survives safe rollback cleanup", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    const before = snapshot(root);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    let raced = false;
    const applied = applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      deps: {
        writeFileSync: (path, bytes, options) => {
          const result = writeFileSync(path, bytes, options);
          if (!raced && String(path).replaceAll("\\", "/").endsWith("/.pipeline-runner-profile-migration-v3/journal.json")) {
            const journal = JSON.parse(String(bytes));
            if (journal.state === "prepared") {
              mkdirSync(join(root, ".codex"));
              writeFileSync(join(root, ".codex", "external-owner.txt"), "external\n");
              raced = true;
            }
          }
          return result;
        },
      },
    });
    assert.equal(raced, true);
    assert.equal(applied.status, "rolled-back");
    assert.equal(readFileSync(join(root, ".codex", "external-owner.txt"), "utf8"), "external\n");
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), false);
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3.lock")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("every changed target rejects a post-prepare pre-commit race without deleting external bytes", () => {
  const probe = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  const changedPaths = planRunnerProfileMigrationV3({ rootDir: probe }).changes.map((change) => change.path);
  rmSync(probe, { recursive: true, force: true });
  for (const [raceIndex, racePath] of changedPaths.entries()) {
    const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
    try {
      const before = snapshot(root);
      const plan = planRunnerProfileMigrationV3({ rootDir: root });
      const external = `external:${racePath}\n`;
      const visited = [];
      const applied = applyRunnerProfileMigrationV3(plan, {
        rootDir: root,
        activate: true,
        deps: {
          beforeCommit: ({ target, journal }) => {
            visited.push(target);
            assert.equal(journal.state, "applying");
            if (target === racePath) writeFileSync(join(root, target), external);
          },
        },
      });
      assert.ok(["rolled-back", "rollback-failed"].includes(applied.status), `${racePath}: ${applied.status}`);
      assert.deepEqual(visited, changedPaths.slice(0, raceIndex + 1), `${racePath}: source-last commit order`);
      assert.equal(readFileSync(join(root, racePath), "utf8"), external, `${racePath}: external bytes survive`);
      const after = snapshot(root);
      for (const path of [...runtimePaths, "pipeline.user.yaml"].filter((path) => path !== racePath)) {
        assert.equal(after[path], before[path], `${racePath}: ${path} restored or untouched`);
      }
      assert.notEqual(applied.status, "applied");
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

record("exclusive absent-target commit closes the race after its final preimage check", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    const racePath = ".codex/agents/critic.toml";
    const target = join(root, racePath);
    const external = "external-absent-window\n";
    let raced = false;
    const applied = applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      deps: {
        linkSync: (from, to) => {
          if (!raced && to === target && String(from).replaceAll("\\", "/").includes(".pipeline-runner-profile-migration-v3/stage-")) {
            writeFileSync(target, external);
            raced = true;
          }
          return linkSync(from, to);
        },
      },
    });
    assert.equal(raced, true);
    assert.equal(applied.status, "rollback-failed");
    assert.equal(readFileSync(target, "utf8"), external);
    assert.notEqual(applied.status, "applied");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("existing-target displacement verifies the exact bytes moved at the commit boundary", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const before = snapshot(root);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    const racePath = ".claude/pipeline.yaml";
    const target = join(root, racePath);
    const external = "external-existing-window\n";
    let raced = false;
    const applied = applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      deps: {
        renameSync: (from, to) => {
          if (!raced && from === target && String(to).replaceAll("\\", "/").includes(".pipeline-runner-profile-migration-v3/displaced-")) {
            writeFileSync(target, external);
            raced = true;
          }
          return renameSync(from, to);
        },
      },
    });
    assert.equal(raced, true);
    assert.equal(applied.status, "rolled-back");
    assert.equal(readFileSync(target, "utf8"), external);
    for (const path of [...runtimePaths, "pipeline.user.yaml"].filter((path) => path !== racePath)) {
      assert.equal(snapshot(root)[path], before[path], `${path} restored or untouched`);
    }
    assert.notEqual(applied.status, "applied");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("current V3 with any missing runtime target remains fail-closed", () => {
  const root = fixture(yaml(v3Intent()), { omitCodex: true });
  try {
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root }).status, "ready");
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "invalid-baseline");
    assert.equal(plan.targets.length, 0);
    assert.match(plan.diagnostics[0].message, /baseline is missing/u);
    assert.equal(existsSync(join(root, ".codex")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("slim valid V3 runtime initialization is explicit, read-only at plan, and atomically applicable", () => {
  const source = yaml(v3Intent());
  const root = fixture(source);
  try {
    rmSync(join(root, ".claude"), { recursive: true, force: true });
    rmSync(join(root, ".codex"), { recursive: true, force: true });
    const before = snapshot(root);

    const defaultPlan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(defaultPlan.status, "invalid-baseline", "missing V3 runtime stays closed without the opt-in");
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, ".claude")), false);
    assert.equal(existsSync(join(root, ".codex")), false);

    const plan = planRunnerProfileMigrationV3({
      rootDir: root,
      initializeMissingRuntimeForSlimV3: true,
    });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v3");
    assert.ok(plan.targets.filter((target) => target.kind === "runtime").every((target) => (
      target.before.status === "absent"
      && target.before.sha256 === null
      && target.before.byteLength === 0
    )));
    assert.deepEqual(snapshot(root), before, "planning must not create or alter runtime targets");
    assert.equal(existsSync(join(root, ".claude")), false);
    assert.equal(existsSync(join(root, ".codex")), false);
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), false);

    const applied = applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true });
    assert.equal(applied.status, "applied");
    assert.ok(runtimePaths.every((path) => existsSync(join(root, path))));
    assert.equal(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), source);
    assert.deepEqual(JSON.parse(readFileSync(join(root, ".claude/pipeline.json"), "utf8")), {
      project: "agent-pipeline-private-overlay",
      verify: "git diff --check HEAD",
      handover: "docs/state.md",
      autonomy: "gated",
      branchModel: "feature-branch",
      worktree: "optional",
      stakes: "private-overlay",
      constraints: ["Public Core owns the runtime projection; private overlay policy may add constraints."],
      humanRoles: { po: { displayLabel: "PO" } },
    });
    assert.match(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /language:\n  human_facing: de\n/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a host-managed-Codex fresh-project apply satisfies its own target boundary invariant", (t) => {
  const hostLimit = readOnlyDirHostLimitation();
  if (hostLimit) { t.skip(hostLimit); return; }
  // Reproduces the host-managed-Codex fresh-project branch: `.codex` is a
  // read-only, empty, host-owned mount (hasCodexRuntimeControlMount), and
  // `.claude/*` runtime targets are absent. `validateTargetBoundary()` must
  // accept the resulting `.claude/`-filtered target array -- before the fix
  // it always threw "V3 transaction has an incomplete target boundary" on
  // this branch, because it compared against the full unfiltered
  // `runtimePaths()` count no matter what the plan actually filtered.
  const root = fixture(yaml(v3Intent()), { omitCodex: true });
  try {
    rmSync(join(root, ".claude"), { recursive: true, force: true });
    mkdirSync(join(root, ".codex"), { recursive: true });
    chmodSync(join(root, ".codex"), 0o555);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.runtimeMode, "host-managed-codex");
    assert.ok(plan.targets.some((target) => target.path.startsWith(".claude/")) === false, "host-managed-Codex plan must not target .claude/*");
    // Detection itself needs `.codex` read-only-and-empty (the host-reserved
    // mount signal); the reserved mount is a live host concern orthogonal to
    // this defect, so once the plan is captured it is made writable again for
    // apply -- isolating the assertion to validateTargetBoundary's own count
    // expectation on the `.claude/`-filtered shape, not to mount permissions.
    chmodSync(join(root, ".codex"), 0o755);
    const applied = applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true });
    assert.equal(applied.status, "applied");
    assert.equal(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), yaml(v3Intent()));
  } finally {
    chmodSync(join(root, ".codex"), 0o755);
    rmSync(root, { recursive: true, force: true });
  }
});

record("overlayCalibration separates a private overlay's own calibration from an ordinary consumer project's, by intent", () => {
  const root = fixture(yaml(v3Intent()));
  try {
    rmSync(join(root, ".claude"), { recursive: true, force: true });
    rmSync(join(root, ".codex"), { recursive: true, force: true });

    // Default (omitted) is `true`: unchanged behaviour for the sole remaining
    // unconditional caller of this literal, private-overlay-activation.mjs.
    const overlayPlan = planRunnerProfileMigrationV3({ rootDir: root, initializeMissingRuntimeForSlimV3: true });
    assert.equal(overlayPlan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(overlayPlan, { rootDir: root, activate: true }).status, "applied");
    const overlayCalibrationBytes = readFileSync(join(root, ".claude/pipeline.json"), "utf8");
    const overlayCalibration = JSON.parse(overlayCalibrationBytes);
    assert.equal(overlayCalibration.project, "agent-pipeline-private-overlay");
    assert.equal(overlayCalibration.verify, "git diff --check HEAD");

    // Only `.claude/pipeline.json` is reset: every other runtime target stays
    // present, so the next plan re-seeds exactly the one target under test.
    rmSync(join(root, ".claude/pipeline.json"));
    const consumerPlan = planRunnerProfileMigrationV3({
      rootDir: root,
      initializeMissingRuntimeForSlimV3: true,
      overlayCalibration: false,
    });
    assert.equal(consumerPlan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(consumerPlan, { rootDir: root, activate: true }).status, "applied");
    const consumerCalibrationBytes = readFileSync(join(root, ".claude/pipeline.json"), "utf8");
    const consumerCalibration = JSON.parse(consumerCalibrationBytes);
    // Pin, both ways: neither the overlay's project identity nor its
    // always-green verify command reaches an ordinary consumer project.
    assert.equal(consumerCalibrationBytes.includes("agent-pipeline-private-overlay"), false);
    assert.notEqual(consumerCalibration.project, "agent-pipeline-private-overlay");
    assert.equal(consumerCalibration.verify, null,
      "consumer projects use the shipped baseline until they configure a project command");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("slim V3 initialization never replaces a present malformed runtime baseline", () => {
  const root = fixture(yaml(v3Intent()));
  try {
    rmSync(join(root, ".claude"), { recursive: true, force: true });
    rmSync(join(root, ".codex"), { recursive: true, force: true });
    const malformed = "language:\n  human_facing: en\nmodelRouting: malformed\n";
    write(root, ".claude/pipeline.yaml", malformed);
    const before = snapshot(root);

    const plan = planRunnerProfileMigrationV3({
      rootDir: root,
      initializeMissingRuntimeForSlimV3: true,
    });
    assert.equal(plan.status, "invalid-baseline");
    assert.equal(plan.targets.length, 0);
    assert.equal(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), malformed);
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, ".codex")), false);
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("legacy compatibility remains closed to malformed and unknown aliases", () => {
  const legacy = publicLegacyIntent();
  legacy.models.implement.model = "sonnet-latest";
  const root = fixture(yaml(legacy), { omitCodex: true });
  try {
    const inspected = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspected.status, "invalid-source");
    assert.ok(inspected.diagnostics.some((entry) => entry.code === "unknown_legacy_route"));
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "invalid-source");
    assert.equal(plan.targets.length, 0);
    assert.equal(existsSync(join(root, ".codex")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("existing V3 source without roles or session stays source-compatible while runtime defaults remain inert", () => {
  const source = yaml(v3Intent());
  const root = fixture(source);
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.sourceKind, "v3");
    assert.equal(plan.status, "ready");
    assert.equal(plan.changes.some((change) => change.path === "pipeline.user.yaml"), false);
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    assert.equal(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), source);
    assert.deepEqual(JSON.parse(readFileSync(join(root, ".claude/pipeline.json"), "utf8")).humanRoles, { po: { displayLabel: "PO" } });
    assert.match(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /session:\n  keep_awake: false\n/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a one-key V3 refresh preserves the complete boundary without renaming unchanged targets", () => {
  const root = fixture(yaml(v3Intent()));
  try {
    const bootstrap = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(applyRunnerProfileMigrationV3(bootstrap, { rootDir: root, activate: true }).status, "applied");
    write(root, ".claude/pipeline.json", "{\n  \"project\": \"fixture\"\n}\n");
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.deepEqual(plan.changes.map((entry) => entry.path), [".claude/pipeline.json"]);
    const committedTargets = [];
    const applied = applyRunnerProfileMigrationV3(plan, {
      rootDir: root,
      activate: true,
      deps: {
        linkSync: (from, to) => {
          // Native join() uses the host separator; the staging-path marker itself is
          // a portable literal, so normalize before the substring check.
          if (String(from).replaceAll("\\", "/").includes(".pipeline-runner-profile-migration-v3/stage-")) committedTargets.push(String(to));
          return linkSync(from, to);
        },
      },
    });
    assert.equal(applied.status, "applied");
    assert.deepEqual(committedTargets, [join(root, ".claude/pipeline.json")]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("authenticated noop apply remains bound to source, runtime digests, and root", () => {
  const root = fixture(yaml(v3Intent()));
  const otherRoot = fixture(yaml(v3Intent()));
  try {
    let bootstrap = planRunnerProfileMigrationV3({ rootDir: root });
    assert.ok(["ready", "noop"].includes(bootstrap.status));
    assert.ok(["applied", "noop"].includes(applyRunnerProfileMigrationV3(bootstrap, { rootDir: root, activate: true }).status));

    const sourcePlan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(sourcePlan.status, "noop");
    writeFileSync(join(root, "pipeline.user.yaml"), `${readFileSync(join(root, "pipeline.user.yaml"), "utf8")}\n`);
    assert.equal(applyRunnerProfileMigrationV3(sourcePlan, { rootDir: root, activate: true }).status, "apply-failed");

    writeFileSync(join(root, "pipeline.user.yaml"), yaml(v3Intent()));
    bootstrap = planRunnerProfileMigrationV3({ rootDir: root });
    assert.ok(["ready", "noop"].includes(bootstrap.status));
    assert.ok(["applied", "noop"].includes(applyRunnerProfileMigrationV3(bootstrap, { rootDir: root, activate: true }).status));
    const runtimePlan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(runtimePlan.status, "noop");
    const runtimeTarget = runtimePaths[0];
    writeFileSync(join(root, runtimeTarget), `${readFileSync(join(root, runtimeTarget), "utf8")}\n`);
    assert.equal(applyRunnerProfileMigrationV3(runtimePlan, { rootDir: root, activate: true }).status, "apply-failed");

    const rootPlan = planRunnerProfileMigrationV3({ rootDir: otherRoot });
    assert.ok(["ready", "noop"].includes(rootPlan.status));
    assert.equal(applyRunnerProfileMigrationV3(rootPlan, { rootDir: root, activate: true }).status, "apply-failed");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(otherRoot, { recursive: true, force: true });
  }
});

record("existing neutral authority mirrors join the authenticated migration transaction without creating absent mirrors", () => {
  const root = fixture(yaml(v3Intent()));
  const absentRoot = fixture(yaml(v3Intent()));
  try {
    const bootstrap = planRunnerProfileMigrationV3({ rootDir: root });
    assert.ok(["ready", "noop"].includes(bootstrap.status));
    assert.ok(["applied", "noop"].includes(applyRunnerProfileMigrationV3(bootstrap, { rootDir: root, activate: true }).status));

    const sourceBefore = readFileSync(join(root, "pipeline.user.yaml"), "utf8");
    const staleManifest = `${readFileSync(join(root, ".claude/pipeline.yaml"), "utf8")}`
      .replace(/human_facing: [^\n]+/u, "human_facing: en")
      + 'unownedMirrorSentinel: "preserve"\n';
    write(root, "project/pipeline.yaml", staleManifest);
    const staleCalibration = JSON.parse(readFileSync(join(root, ".claude/pipeline.json"), "utf8"));
    staleCalibration.humanRoles.po.displayLabel = "Stale";
    staleCalibration.unownedMirrorSentinel = true;
    write(root, "project/pipeline.json", `${JSON.stringify(staleCalibration, null, 2)}\n`);

    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
    assert.deepEqual(plan.changes.map((entry) => entry.path), ["project/pipeline.json", "project/pipeline.yaml"]);
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    assert.equal(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), sourceBefore, "source stays unchanged when only mirrors drift");
    const legacyManifest = parseYaml(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"));
    const updatedManifest = parseYaml(readFileSync(join(root, "project/pipeline.yaml"), "utf8"));
    assert.deepEqual(updatedManifest.language, legacyManifest.language);
    assert.deepEqual(updatedManifest.modelRouting, legacyManifest.modelRouting);
    assert.deepEqual(updatedManifest.runnerRoutes, legacyManifest.runnerRoutes);
    assert.equal(updatedManifest.unownedMirrorSentinel, "preserve");
    const legacyCalibration = JSON.parse(readFileSync(join(root, ".claude/pipeline.json"), "utf8"));
    const updatedCalibration = JSON.parse(readFileSync(join(root, "project/pipeline.json"), "utf8"));
    assert.deepEqual(updatedCalibration.humanRoles, legacyCalibration.humanRoles);
    assert.equal(updatedCalibration.unownedMirrorSentinel, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");

    write(root, "project/pipeline.yaml", readFileSync(join(root, "project/pipeline.yaml"), "utf8").replace(/human_facing: [^\n]+/u, "human_facing: en"));
    const rollbackBefore = {
      runtime: snapshot(root),
      mirrors: Object.fromEntries(["project/pipeline.yaml", "project/pipeline.json"].map((path) => [path, readFileSync(join(root, path), "utf8")])),
    };
    const interruptedPlan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(interruptedPlan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(interruptedPlan, {
      rootDir: root,
      activate: true,
      interruptAfterRename: ({ target }) => target === "project/pipeline.yaml",
    }).status, "interrupted");
    const recoveryPlan = planPendingTransactionRecoveryV3({ rootDir: root });
    assert.equal(recoveryPlan.status, "ready");
    const recoveryAuthorization = authorizePendingTransactionRecoveryV3(recoveryPlan, {
      deliverPreview: (_preview, invocation) => previewAck(invocation, "ack-neutral-mirror-rollback"),
    });
    assert.equal(applyPendingTransactionRecoveryV3(recoveryPlan, {
      rootDir: root,
      authorization: recoveryAuthorization,
    }).status, "recovered");
    assert.deepEqual({
      runtime: snapshot(root),
      mirrors: Object.fromEntries(["project/pipeline.yaml", "project/pipeline.json"].map((path) => [path, readFileSync(join(root, path), "utf8")])),
    }, rollbackBefore, "recovery restores the drifted existing mirror preimage");

    write(root, "project/pipeline.yaml", `${readFileSync(join(root, "project/pipeline.yaml"), "utf8")}# changed since plan\n`);
    const stalePlan = planRunnerProfileMigrationV3({ rootDir: root });
    write(root, "project/pipeline.yaml", `${readFileSync(join(root, "project/pipeline.yaml"), "utf8")}# external change after plan\n`);
    const staleBytes = readFileSync(join(root, "project/pipeline.yaml"), "utf8");
    assert.equal(applyRunnerProfileMigrationV3(stalePlan, { rootDir: root, activate: true }).status, "apply-failed");
    assert.equal(readFileSync(join(root, "project/pipeline.yaml"), "utf8"), staleBytes, "changed mirror bytes survive refusal");

    const absentBootstrap = planRunnerProfileMigrationV3({ rootDir: absentRoot });
    assert.ok(["ready", "noop"].includes(absentBootstrap.status));
    assert.ok(["applied", "noop"].includes(applyRunnerProfileMigrationV3(absentBootstrap, { rootDir: absentRoot, activate: true }).status));
    assert.equal(existsSync(join(absentRoot, "project/pipeline.yaml")), false);
    assert.equal(existsSync(join(absentRoot, "project/pipeline.json")), false);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: absentRoot }).status, "noop");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(absentRoot, { recursive: true, force: true });
  }
});

record("an unsafe existing neutral authority mirror fails planning without a transaction", (t) => {
  const hostLimit = symlinkHostLimitation();
  if (hostLimit) { t.skip(hostLimit); return; }
  const root = fixture(yaml(v3Intent()));
  try {
    mkdirSync(join(root, "project"));
    symlinkSync(join(root, "pipeline.user.yaml"), join(root, "project", "pipeline.yaml"));
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "invalid-baseline");
    assert.equal(existsSync(join(root, ".pipeline-runner-profile-migration-v3")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("legacy V3 Critic route and runnerRoutes refresh through sanctioned re-apply", () => {
  const intent = v3Intent();
  intent.routing.duties.critic_normal.codex.selector.value = "gpt-5.6-terra";
  intent.routing.duties.critic_normal.codex.effort = "xhigh";
  delete intent.critic_export;
  const root = fixture(yaml(intent));
  // C22 (AC-108): an existing project whose Critic files carry the seed WITHOUT the sandbox key (the fixture's critic.toml) migrates through this
  // same route to bytes that carry it; a hand-edited sandbox value (the high-risk file here) is re-projected like the other owned keys.
  writeFileSync(join(root, ".codex/agents/critic-high-risk.toml"), '# critic-high-risk-prefix-sentinel\nmodel = "old-critic-high-risk"\nmodel_reasoning_effort = "medium"\nname = "keep-critic-high-risk"\nsandbox_mode = "workspace-write"\n[metadata]\nmodel_reasoning_effort = "nested-must-stay"\n');
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v3-refresh");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const refreshed = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    // QG-04 restated (C23, routing is project-owned): the refresh fills critic_export (Core-owned) and keeps the project's own
    // Critic route (gpt-5.6-terra / xhigh); the projected Codex Critic file carries that project value.
    assert.equal(refreshed.routing.duties.critic_normal.codex.selector.value, "gpt-5.6-terra");
    assert.equal(refreshed.routing.duties.critic_normal.codex.effort, "xhigh");
    assert.equal(refreshed.critic_export.schema, "pipeline.critic-export-policy.v1");
    assert.match(readFileSync(join(root, ".codex/agents/critic.toml"), "utf8"), /model = "gpt-5\.6-terra"/u);
    assert.match(readFileSync(join(root, ".codex/agents/critic.toml"), "utf8"), /^# critic-prefix-sentinel\n[\s\S]*name = "keep-critic"\nsandbox_mode = "read-only"\n\[metadata\]\nmodel_reasoning_effort = "nested-must-stay"\n$/u);
    assert.match(readFileSync(join(root, ".codex/agents/critic-high-risk.toml"), "utf8"), /name = "keep-critic-high-risk"\nsandbox_mode = "read-only"\n\[metadata\]\n/u);
    assert.doesNotMatch(readFileSync(join(root, ".codex/agents/critic-high-risk.toml"), "utf8"), /workspace-write/u);
    assert.doesNotMatch(readFileSync(join(root, ".codex/agents/implementor.toml"), "utf8"), /sandbox_mode/u);
    // C68-D15: the fixed sandbox is per role. The browser-verifier fixture carries the old global value (read-only); the same route re-projects it to
    // the role's own workspace-write, and the Critics above stayed read-only.
    assert.match(readFileSync(join(root, ".codex/agents/browser-verifier.toml"), "utf8"), /name = "keep-browser-verifier"\nsandbox_mode = "workspace-write"\n\[metadata\]\n/u);
    assert.doesNotMatch(readFileSync(join(root, ".codex/agents/browser-verifier.toml"), "utf8"), /read-only/u);
    assert.doesNotMatch(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /runnerRoutes|worktype_mini_advisor/u);
    assert.match(readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"), /criticExport:\n  policy: pipeline\.critic-export-policy\.v1/u);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("the registry-refresh table covers every declared Core-owned V3 surface generically", () => {
  // NVA-REGISTRYREFRESH-1 (widened per coordinator correction): the refresh
  // is table-driven (CORE_OWNED_V3_SURFACES, runner-profiles-v3.mjs) rather
  // than a per-field branch, so this test derives the expected set of
  // refreshed paths FROM that table -- never by enumerating "routing" and
  // "critic_export" by hand -- proving the "one table entry, no new refresh
  // code" property instead of merely asserting it.
  const intent = v3Intent();
  for (const surface of CORE_OWNED_V3_SURFACES) delete intent[surface.path];
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    assert.deepEqual(
      inspection.compatibilityDeltas.map((delta) => delta.path).sort(),
      CORE_OWNED_V3_SURFACES.map((surface) => surface.path).sort(),
    );
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v3-refresh");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const refreshed = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.equal(validatePipelineUserV3(refreshed).ok, true);
    for (const surface of CORE_OWNED_V3_SURFACES) assert.deepEqual(refreshed[surface.path], surface.registryValue(loadRunnerProfilesV3Registry()));
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a source stale in both routing and critic_export classifies as v3-refresh with both deltas recorded", () => {
  const intent = v3Intent();
  // QG-04 restated (C23, routing is project-owned): a low effort no longer makes routing stale; a missing cell does, and the
  // project's low effort must survive next to the filled cell.
  intent.routing.duties.critic_normal.codex.effort = "low";
  delete intent.routing.duties.read.claude;
  intent.critic_export.rules.pop();
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    assert.deepEqual(inspection.compatibilityDeltas, [
      {
        name: "closed-v3-routing-registry-refresh",
        path: "routing",
        from: "previous-public-core-registry",
        to: "current-public-core-registry",
      },
      {
        name: "closed-critic-export-policy-refresh",
        path: "critic_export",
        from: "previous-public-core-registry",
        to: "current-public-core-registry",
      },
    ]);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v3-refresh");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const refreshed = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    const registry = loadRunnerProfilesV3Registry();
    assert.deepEqual(refreshed.routing, { profiles: registry.profiles, duties: { ...registry.duties, critic_normal: { ...registry.duties.critic_normal, codex: { ...registry.duties.critic_normal.codex, effort: "low" } } } });
    assert.deepEqual(refreshed.critic_export, registry.criticExportPolicy);
    assert.equal(validatePipelineUserV3(refreshed).ok, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decision 3): a refresh is additive for routing.
record("a refresh keeps every changed routing value and fills a removed cell from the registry", () => {
  const intent = v3Intent();
  intent.routing.duties.deep.claude.effort = "xhigh";
  intent.routing.duties.mechanic.claude.selector = { kind: "alias", value: "sonnet" };
  intent.routing.profiles.mini.execution_phase.codex.effort = "low";
  delete intent.routing.duties.read.claude;
  delete intent.routing.profiles.mini.design_phase.antigravity;
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    assert.deepEqual(inspection.compatibilityDeltas.map((delta) => [delta.name, delta.path]), [["closed-v3-routing-registry-refresh", "routing"]]);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const refreshed = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    const registry = loadRunnerProfilesV3Registry();
    assert.equal(refreshed.routing.duties.deep.claude.effort, "xhigh");
    assert.deepEqual(refreshed.routing.duties.mechanic.claude.selector, { kind: "alias", value: "sonnet" });
    assert.equal(refreshed.routing.profiles.mini.execution_phase.codex.effort, "low");
    assert.deepEqual(refreshed.routing.duties.read.claude, registry.duties.read.claude);
    assert.deepEqual(refreshed.routing.profiles.mini.design_phase.antigravity, registry.profiles.mini.design_phase.antigravity);
    assert.equal(validatePipelineUserV3(refreshed).ok, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a valid project whose routing differs from the registry needs no refresh and is not rewritten", () => {
  const intent = v3Intent();
  intent.routing.duties.deep.claude.effort = "xhigh";
  const source = yaml(intent);
  const root = fixture(source);
  try {
    assert.equal(inspectRunnerProfileMigrationV3({ rootDir: root }).sourceKind, "v3");
    assert.equal(readFileSync(join(root, "pipeline.user.yaml"), "utf8"), source);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a source stale only in critic_export classifies as v3-refresh", () => {
  const intent = v3Intent();
  intent.critic_export.mode = "audit-only";
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    assert.deepEqual(inspection.compatibilityDeltas, [{
      name: "closed-critic-export-policy-refresh",
      path: "critic_export",
      from: "previous-public-core-registry",
      to: "current-public-core-registry",
    }]);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(plan.sourceKind, "v3-refresh");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const refreshed = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.deepEqual(refreshed.critic_export, loadRunnerProfilesV3Registry().criticExportPolicy);
    assert.equal(validatePipelineUserV3(refreshed).ok, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a source with critic_export entirely absent still fills it in unchanged", () => {
  const intent = v3Intent();
  delete intent.critic_export;
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    assert.deepEqual(inspection.compatibilityDeltas, [{
      name: "closed-critic-export-policy",
      path: "critic_export",
      from: "absent/default-deny",
      to: "digest-bound-allowlist",
    }]);
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const refreshed = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.deepEqual(refreshed.critic_export, loadRunnerProfilesV3Registry().criticExportPolicy);
    assert.equal(validatePipelineUserV3(refreshed).ok, true);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a source with an unrelated defect that survives the registry refresh still classifies invalid", () => {
  const intent = v3Intent();
  intent.critic_export.mode = "audit-only";
  intent.gates.claude_md_max_lines = 0;
  const root = fixture(yaml(intent));
  try {
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "invalid-source");
    assert.ok(inspection.diagnostics.some((entry) => entry.path === "$.gates"));
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "invalid-source");
    assert.equal(plan.targets.length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("CLI enforces inspect/plan/apply and explicit activation", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    assert.equal(runCli(["inspect", "--root", root]).status, 0);
    assert.equal(runCli(["plan", "--root", root]).json.status, "ready");
    const before = snapshot(root);
    const inactive = runCli(["apply", "--root", root]);
    assert.equal(inactive.json.status, "activation-required");
    assert.equal(inactive.preview, null);
    assert.deepEqual(snapshot(root), before);
    const active = runCli(["apply", "--root", root, "--activate"]);
    assert.equal(active.json.status, "applied");
    assert.equal(active.preview.schema, "pipeline.runner-profile-migration-prewrite-preview.v3");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("CLI activated apply emits the complete classified preview before any target mutation", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    const before = snapshot(root);
    const expectedPlan = planRunnerProfileMigrationV3({ rootDir: root });
    let output = ""; let previewOutput = ""; let observedAtPreview = null;
    const status = migrationCli(["apply", "--root", root, "--activate"], {
      write: (chunk) => { output += String(chunk); },
      writePreview: (chunk) => {
        observedAtPreview = snapshot(root);
        previewOutput += String(chunk);
      },
    });
    assert.equal(status, 0);
    assert.equal(JSON.parse(output).status, "applied", "stdout remains one machine-readable final result");
    assert.deepEqual(observedAtPreview, before, "preview callback must run before any source/runtime preimage changes");
    assert.equal(existsSync(join(root, ".codex")), true, "apply occurs only after the preview callback returns");

    const preview = JSON.parse(previewOutput);
    assert.equal(preview.schema, "pipeline.runner-profile-migration-prewrite-preview.v3");
    assert.equal(preview.status, "pre-write-preview");
    assert.deepEqual(preview.candidate, {
      planSchema: expectedPlan.schema,
      source: "pipeline.user.yaml",
      sourceKind: "v0",
      sourceSha256: expectedPlan.sourceSha256,
      intentSha256: expectedPlan.intentSha256,
    });
    assert.deepEqual(preview.activation, { requested: true, sourceCommittedLast: true });
    assert.deepEqual(preview.targets, expectedPlan.targets.map((target) => ({
      path: target.path,
      kind: target.kind,
      preWrite: target.preWrite,
      before: target.before,
      after: target.after,
      changed: target.changed,
    })));
    assert.ok(preview.targets.every((target) => target.preWrite.trackingStatus === "repository-policy-dependent"));
    assert.deepEqual(preview.targets.find((target) => target.path === ".codex/config.toml").preWrite, {
      dataClass: "project-runtime-projection",
      logicalTargetRoot: ".codex",
      trackingStatus: "repository-policy-dependent",
      ownerMode: "preserve-only",
    });
    const serialized = JSON.stringify(preview);
    for (const forbidden of ["after.bytes", "settings-unowned-sentinel", "old-implementor", "old-critic", "model =", "private"]) {
      assert.equal(serialized.includes(forbidden), false, `preview must not contain ${forbidden}`);
    }
    assert.equal(Object.hasOwn(preview.candidate, "root"), false, "preview never exports an absolute project coordinate");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("CLI production preview contract completes bounded short writes before activation", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    const before = snapshot(root);
    let output = ""; const chunks = []; let writeCalls = 0;
    const status = migrationCli(["apply", "--root", root, "--activate"], {
      write: (chunk) => { output += String(chunk); },
      previewWriteSync: (fd, buffer, offset, length) => {
        assert.equal(fd, 2);
        assert.deepEqual(snapshot(root), before, "every synchronous preview write precedes target mutation");
        const written = Math.min(11, length);
        chunks.push(Buffer.from(buffer.subarray(offset, offset + written)));
        writeCalls += 1;
        return written;
      },
    });
    assert.equal(status, 0);
    assert.equal(JSON.parse(output).status, "applied");
    assert.ok(writeCalls > 1, "the seam must exercise short-write completion");
    const preview = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(preview.schema, "pipeline.runner-profile-migration-prewrite-preview.v3");
    assert.equal(preview.targets.length, runtimePaths.length + 1);
    assert.ok(preview.targets.every((target) => target.preWrite.trackingStatus === "repository-policy-dependent"));
    assert.equal(JSON.stringify(preview).includes("after.bytes"), false);
    assert.equal(existsSync(join(root, ".codex/config.toml")), true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("CLI production preview zero-progress and failure seams stop before apply", () => {
  for (const [name, previewWriteSync] of [
    ["zero-progress", () => 0],
    ["failed-write", () => { throw new Error("fd2 failed with private detail"); }],
  ]) {
    const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
    try {
      const before = snapshot(root); let output = "";
      const status = migrationCli(["apply", "--root", root, "--activate"], {
        write: (chunk) => { output += String(chunk); },
        previewWriteSync,
      });
      assert.equal(status, 1, name);
      const result = JSON.parse(output);
      assert.equal(result.status, "preview-failed", name);
      assert.equal(output.includes("private detail"), false, name);
      assert.deepEqual(snapshot(root), before, name);
      assert.equal(existsSync(join(root, ".codex")), false, name);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

record("CLI preview-channel failure returns one sanitized result and cannot activate", () => {
  const root = fixture(yaml(publicLegacyIntent()), { omitCodex: true });
  try {
    const before = snapshot(root);
    let output = "";
    const status = migrationCli(["apply", "--root", root, "--activate"], {
      write: (chunk) => { output += String(chunk); },
      writePreview: () => { throw new Error("private injected preview detail"); },
    });
    assert.equal(status, 1);
    const result = JSON.parse(output);
    assert.equal(result.status, "preview-failed");
    assert.equal(result.diagnostics[0].code, "preview_write_failed");
    assert.equal(output.includes("private injected preview detail"), false);
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, ".codex")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("CLI previews a classified pending recovery before recovery and activation", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const original = durableSnapshot(root);
    const interrupted = applyRunnerProfileMigrationV3(planRunnerProfileMigrationV3({ rootDir: root }), {
      rootDir: root,
      activate: true,
      interruptAfterRename: ({ index }) => index === 1,
    });
    assert.equal(interrupted.status, "interrupted");
    const pending = durableSnapshot(root);
    assert.notDeepEqual(pending, original);
    assert.equal(runCli(["inspect", "--root", root]).json.status, "recovery-required");
    assert.deepEqual(durableSnapshot(root), pending, "CLI inspect must not recover without a preview");
    assert.equal(runCli(["plan", "--root", root]).json.status, "recovery-required");
    assert.deepEqual(durableSnapshot(root), pending, "CLI plan must not recover without a preview");

    let output = ""; const previews = [];
    const status = migrationCli(["apply", "--root", root, "--activate"], {
      write: (chunk) => { output += String(chunk); },
      writePreview: (chunk) => {
        const preview = JSON.parse(String(chunk));
        previews.push({ preview, observed: durableSnapshot(root) });
      },
    });
    assert.equal(status, 0);
    assert.equal(JSON.parse(output).status, "applied");
    assert.equal(previews.length, 2);
    assert.equal(previews[0].preview.operation, "recovery");
    assert.deepEqual(previews[0].observed, pending, "complete recovery preview precedes every recovery mutation");
    assert.equal(previews[0].preview.recovery.journalSchema, "pipeline.runner-profile-migration-journal.v3");
    assert.match(previews[0].preview.recovery.journalSha256, /^[a-f0-9]{64}$/u);
    assert.ok(previews[0].preview.targets.some((target) => target.action === "restore-recorded-preimage"));
    assert.ok(previews[0].preview.targets.every((target) => target.preWrite.trackingStatus === "repository-policy-dependent"));
    assert.equal(previews[1].preview.operation, "activation");
    assert.deepEqual(previews[1].observed, original, "activation preview follows completed recovery and precedes activation");
    const serialized = JSON.stringify(previews.map(({ preview }) => preview));
    for (const forbidden of [root, "settings-unowned-sentinel", "old-implementor", "old-critic", "after.bytes"]) {
      assert.equal(serialized.includes(forbidden), false, `recovery preview must not contain ${forbidden}`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("CLI completes bounded short writes for pending recovery before touching its journal", () => {
  const root = fixture(yaml(v2Intent()));
  try {
    const interrupted = applyRunnerProfileMigrationV3(planRunnerProfileMigrationV3({ rootDir: root }), {
      rootDir: root,
      activate: true,
      interruptAfterRename: ({ index }) => index === 1,
    });
    assert.equal(interrupted.status, "interrupted");
    const pending = durableSnapshot(root);
    let output = ""; let callsWithPendingJournal = 0; let callsAfterRecovery = 0;
    const status = migrationCli(["apply", "--root", root, "--activate"], {
      write: (chunk) => { output += String(chunk); },
      previewWriteSync: (_fd, _buffer, _offset, length) => {
        if (existsSync(join(root, ".pipeline-runner-profile-migration-v3/journal.json"))) {
          assert.deepEqual(durableSnapshot(root), pending, "each recovery-preview short write precedes recovery mutation");
          callsWithPendingJournal += 1;
        } else callsAfterRecovery += 1;
        // A short-write step well below the ~5.4KB preview payload: still
        // forces multiple bounded-completion iterations (the behavior under
        // test) while capping them at roughly 3-4 instead of ~57, since each
        // iteration re-runs the expensive recursive durableSnapshot() and a
        // long chain of those risked tripping the real production 1000ms
        // callback-timeout liveness bound under load on native filesystem I/O
        // (observed as a flaky failure during a full verify run).
        return Math.min(1800, length);
      },
    });
    assert.equal(status, 0);
    assert.equal(JSON.parse(output).status, "applied");
    assert.ok(callsWithPendingJournal > 1, "recovery preview must exercise bounded short-write completion");
    assert.ok(callsAfterRecovery > 1, "activation preview must also complete before activation");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("CLI recovery-preview zero-progress and errors preserve pending repo and journal bytes", () => {
  for (const [name, previewWriteSync] of [
    ["zero-progress", () => 0],
    ["failed-write", () => { throw new Error("recovery channel private detail"); }],
  ]) {
    const root = fixture(yaml(v2Intent()));
    try {
      const interrupted = applyRunnerProfileMigrationV3(planRunnerProfileMigrationV3({ rootDir: root }), {
        rootDir: root,
        activate: true,
        interruptAfterRename: ({ index }) => index === 1,
      });
      assert.equal(interrupted.status, "interrupted");
      const pending = durableSnapshot(root); let output = "";
      const status = migrationCli(["apply", "--root", root, "--activate"], {
        write: (chunk) => { output += String(chunk); },
        previewWriteSync,
      });
      assert.equal(status, 1, name);
      const result = JSON.parse(output);
      assert.equal(result.status, "preview-failed", name);
      assert.equal(result.diagnostics[0].message, "pre-write preview channel failed before recovery", name);
      assert.equal(output.includes("private detail"), false, name);
      assert.deepEqual(durableSnapshot(root), pending, `${name}: repo and recovery journal remain byte-identical`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

record("the shipped v1 seed converts directly to V3 without a persistent V2 intermediate", () => {
  const root = fixture(renderUserYaml(buildDefaultAnswers()));
  try {
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.sourceKind, "v1");
    assert.equal(plan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const intent = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.equal(intent.schema, "pipeline.user.v3");
    assert.equal(validatePipelineUserV3(intent).ok, true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// A freshly onboarded project seeds its neutral-tier manifest from
// freshManifestBytes() and its legacy compatibility tier through the slim V3
// runtime initialization in this module. While both were written from separate
// literals, adding the gate chapter to the neutral seed alone silently split
// the two tiers: a reader resolving the legacy tier saw no gates at all.
function freshlyOnboardedRoot(runner = "claude") {
  const root = mkdtempSync(join(tmpdir(), "runner-profile-v3-fresh-"));
  try {
    const portable = planProjectOnboardingV3({ rootDir: root, runner });
    assert.equal(portable.status, "ready", "fresh onboarding must plan");
    assert.equal(applyProjectOnboardingV3(portable, { rootDir: root, activate: true }).status, "applied");
    const runtime = planProjectOnboardingLifecycleV4({ rootDir: root, operation: "runtime", runner });
    assert.equal(runtime.status, "runtime-initialization-required");
    const argv = runtime.nextAction?.argv ?? [];
    const initialized = applyProjectOnboardingLifecycleV4({
      rootDir: root,
      operation: "runtime",
      runner,
      planSha256: argv[argv.indexOf("--plan-sha256") + 1],
      activate: true,
    });
    assert.equal(initialized.status, "intake-required", "runtime initialization must seed the compatibility tier");
    return root;
  } catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
}
function manifestTiers(root) {
  return {
    neutral: readFileSync(join(root, "project/pipeline.yaml"), "utf8"),
    legacy: readFileSync(join(root, ".claude/pipeline.yaml"), "utf8"),
  };
}

record("a freshly onboarded project seeds both manifest tiers byte-identically", () => {
  const root = freshlyOnboardedRoot();
  try {
    const tiers = manifestTiers(root);
    assert.equal(
      tiers.legacy,
      tiers.neutral,
      "the legacy compatibility tier must not be written from a second seed",
    );
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("both freshly seeded manifest tiers resolve the same gate chapter", () => {
  const root = freshlyOnboardedRoot();
  try {
    const tiers = manifestTiers(root);
    const neutralGate = gateConfig(parseYaml(tiers.neutral), "dev-plan");
    const legacyGate = gateConfig(parseYaml(tiers.legacy), "dev-plan");
    assert.notEqual(neutralGate, null, "the neutral tier must seed a live dev-plan gate");
    assert.deepEqual(legacyGate, neutralGate, "a reader resolving either tier must see the same gate");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("a customised existing manifest is never replaced by the fresh seed", () => {
  const root = fixture(yaml(v3Intent()));
  try {
    const manifestPath = join(root, ".claude/pipeline.yaml");
    const customised = readFileSync(manifestPath, "utf8");
    const plan = planRunnerProfileMigrationV3({ rootDir: root, initializeMissingRuntimeForSlimV3: true });
    assert.equal(plan.status, "ready");
    const target = plan.targets.find((entry) => entry.path === ".claude/pipeline.yaml");
    assert.equal(target.before.status, "present", "a present target keeps its own preimage, never a seed");
    assert.equal(target.before.byteLength, Buffer.byteLength(customised, "utf8"));
    assert.equal(target.preWrite.ownerMode, "owned-keys-preserve-unowned");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const written = readFileSync(manifestPath, "utf8");
    for (const sentinel of ["# pipeline-prefix-sentinel", "unownedBefore: exact", "unownedAfter: exact"]) {
      assert.equal(written.includes(sentinel), true, `user-owned content survives: ${sentinel}`);
    }
    assert.equal(
      gateConfig(parseYaml(written), "dev-plan"),
      null,
      "the fresh gate chapter must not be injected into an existing project's manifest",
    );
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("fresh single-runner projects project only enabled native targets, including after runtime apply", () => {
  for (const runner of ["claude", "antigravity"]) {
    const root = freshlyOnboardedRoot(runner);
    try {
      const source = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
      assert.deepEqual(source.runners, { enabled: [runner], default: runner });
      assert.equal(existsSync(join(root, ".codex")), false, `${runner} must not receive Codex files`);
      const after = planRunnerProfileMigrationV3({ rootDir: root });
      assert.equal(after.status, "noop", `${runner} must be current after runtime apply`);
      assert.equal(after.decisionConflicts.length, 0, `${runner} must not owe Codex model decisions`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  const codex = mkdtempSync(join(tmpdir(), "runner-profile-v3-fresh-codex-"));
  try {
    const seed = planProjectOnboardingV3({ rootDir: codex, runner: "codex" });
    assert.equal(seed.status, "ready");
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: codex, activate: true }).status, "applied");
    const source = parseYaml(readFileSync(join(codex, "pipeline.user.yaml"), "utf8"));
    assert.deepEqual(source.runners, { enabled: ["codex"], default: "codex" });
    const runtime = planRunnerProfileMigrationV3({ rootDir: codex, initializeMissingRuntimeForSlimV3: true, overlayCalibration: false });
    assert.equal(runtime.status, "ready");
    assert.ok(runtime.targets.some((target) => target.path === ".codex/agents/consult-advisor.toml"));
  } finally { rmSync(codex, { recursive: true, force: true }); }
});

record("a Claude project can explicitly enable Codex after its initial runner-only seed", () => {
  const root = freshlyOnboardedRoot();
  try {
    const sourcePath = join(root, "pipeline.user.yaml");
    const before = readFileSync(sourcePath, "utf8");
    const after = before.replace('enabled:\n    - "claude"\n', 'enabled:\n    - "claude"\n    - "codex"\n');
    assert.notEqual(after, before);
    writeFileSync(sourcePath, after);
    const runtime = planRunnerProfileMigrationV3({ rootDir: root, initializeMissingRuntimeForSlimV3: true, overlayCalibration: false });
    assert.equal(runtime.status, "ready");
    assert.ok(runtime.targets.some((target) => target.path === ".codex/agents/consult-advisor.toml"));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// GREENFIELD-T (backlog/items/2026-09-29-claude-greenfield-seeds-unselected-codex-targets.md).
// d1a015ff5 made a single-runner enrolment project only its own native runtime.
// The two cases it added assert the DISK after runtime apply; neither asserts
// the PUBLISHED PLAN surface. The cases below pin that surface -- which paths a
// plan publishes in plan.targets / plan.changes per enrolled runner -- so an
// unselected `.codex/*` target cannot reappear there.
const claudeTierPaths = runtimePaths.filter((path) => path.startsWith(".claude/"));
const codexTierPaths = runtimePaths.filter((path) => path.startsWith(".codex/"));
function slimRuntimePlan(root) {
  return planRunnerProfileMigrationV3({ rootDir: root, initializeMissingRuntimeForSlimV3: true, overlayCalibration: false });
}
function publishedRuntimePaths(plan) {
  return plan.targets.map((target) => target.path).filter((path) => runtimePaths.includes(path)).sort();
}
function portableOnboardedRoot(runner) {
  const root = mkdtempSync(join(tmpdir(), `runner-profile-v3-portable-${runner}-`));
  try {
    const seed = planProjectOnboardingV3({ rootDir: root, runner });
    assert.equal(seed.status, "ready", `${runner} portable onboarding must plan`);
    assert.equal(applyProjectOnboardingV3(seed, { rootDir: root, activate: true }).status, "applied");
    assert.deepEqual(parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8")).runners, { enabled: [runner], default: runner });
    return root;
  } catch (error) { rmSync(root, { recursive: true, force: true }); throw error; }
}
function assertNoUnselectedCodexTargets(runner) {
  const root = portableOnboardedRoot(runner);
  try {
    const plan = slimRuntimePlan(root);
    assert.equal(plan.status, "ready", `${runner}: ${JSON.stringify(plan.diagnostics)}`);
    assert.equal(plan.runtimeMode, "standard");
    assert.deepEqual(plan.targets.filter((target) => target.path.startsWith(".codex/")).map((target) => target.path), [], `${runner} must not publish an unselected Codex target`);
    assert.deepEqual(plan.changes.filter((change) => change.path.startsWith(".codex/")).map((change) => change.path), [], `${runner} must not change an unselected Codex target`);
    const published = publishedRuntimePaths(plan);
    assert.deepEqual(published, [...claudeTierPaths].sort(), `${runner} publishes the shared neutral/Claude tier in full`);
    for (const target of plan.targets.filter((entry) => claudeTierPaths.includes(entry.path))) {
      assert.deepEqual(target.before, { status: "absent", sha256: null, byteLength: 0 }, `${runner}: ${target.path} is a first-time addition`);
      assert.equal(target.changed, true);
    }
    assert.deepEqual(plan.decisionConflicts, [], `${runner} must not owe Codex model decisions`);
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    assert.equal(existsSync(join(root, ".codex")), false, `${runner} apply must not create .codex`);
    const after = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(after.status, "noop", `${runner} must be current without any Codex file: ${JSON.stringify(after.diagnostics)}`);
    assert.deepEqual(after.targets.filter((target) => target.path.startsWith(".codex/")).map((target) => target.path), []);
    assert.deepEqual(after.decisionConflicts, []);
    return published;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

record("a Claude-only enrolment publishes no .codex/* target, whether the Codex files are seeded, absent or refreshed", () => {
  assertNoUnselectedCodexTargets("claude");
  // The V3 and V3-refresh sources reach the disabled-Codex baseline branch of
  // runtimeBaselines() with the Claude tier present and every .codex/* target
  // absent: the plan must neither fail "baseline is missing" nor publish one.
  for (const refresh of [false, true]) {
    const label = refresh ? "v3-refresh" : "v3";
    const intent = v3Intent();
    intent.runners = { enabled: ["claude"], default: "claude" };
    if (refresh) intent.routing.duties.implement.codex.effort = "low";
    const root = fixture(yaml(intent), { omitCodex: true });
    try {
      const plan = planRunnerProfileMigrationV3({ rootDir: root });
      assert.ok(["ready", "noop"].includes(plan.status), `${label}: ${plan.status} ${JSON.stringify(plan.diagnostics)}`);
      assert.deepEqual(plan.targets.filter((target) => target.path.startsWith(".codex/")).map((target) => target.path), [], `${label} must not publish a Codex target`);
      assert.deepEqual(plan.changes.filter((change) => change.path.startsWith(".codex/")).map((change) => change.path), [], `${label} must not change a Codex target`);
      if (plan.status === "ready") assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
      assert.equal(existsSync(join(root, ".codex")), false, `${label} must not create .codex`);
      assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop", `${label} must be current without a Codex file`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});

record("a Codex enrolment publishes every native .codex/* target alongside the shared tier", () => {
  const root = portableOnboardedRoot("codex");
  try {
    const plan = slimRuntimePlan(root);
    assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
    assert.equal(plan.runtimeMode, "standard");
    const codexTargets = plan.targets.filter((target) => target.path.startsWith(".codex/"));
    assert.deepEqual(codexTargets.map((target) => target.path).sort(), [...codexTierPaths].sort(), "the complete native Codex set is published");
    for (const target of codexTargets) {
      assert.deepEqual(target.before, { status: "absent", sha256: null, byteLength: 0 }, `${target.path} is a first-time addition`);
      assert.equal(target.after.status, "present");
      assert.equal(target.changed, true);
    }
    assert.deepEqual(publishedRuntimePaths(plan), [...runtimePaths].sort(), "the shared neutral/Claude tier is still published");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    for (const path of runtimePaths) assert.equal(existsSync(join(root, path)), true, `${path} is written`);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("an Antigravity enrolment publishes its own tier and no Codex target", () => {
  // Antigravity has no native runtime target in this projection: its own tier is
  // the shared neutral/Claude one, so it must publish exactly what Claude does.
  const antigravity = assertNoUnselectedCodexTargets("antigravity");
  const claude = assertNoUnselectedCodexTargets("claude");
  assert.deepEqual(antigravity, claude);
});

record("a later Codex activation adds only the Codex targets and shows no false drift for the existing baselines", () => {
  const root = freshlyOnboardedRoot("claude");
  const shared = [...claudeTierPaths, "project/pipeline.json", "project/pipeline.yaml"];
  const bytes = () => Object.fromEntries(shared.map((path) => [path, readFileSync(join(root, path), "utf8")]));
  try {
    assert.equal(existsSync(join(root, ".codex")), false);
    const baselines = bytes();
    const sourcePath = join(root, "pipeline.user.yaml");
    const before = readFileSync(sourcePath, "utf8");
    const after = before.replace('enabled:\n    - "claude"\n', 'enabled:\n    - "claude"\n    - "codex"\n');
    assert.notEqual(after, before);
    writeFileSync(sourcePath, after);
    const plan = slimRuntimePlan(root);
    assert.equal(plan.status, "ready", JSON.stringify(plan.diagnostics));
    assert.equal(plan.runtimeMode, "standard");
    for (const target of plan.targets.filter((entry) => shared.includes(entry.path))) {
      assert.equal(target.before.status, "present", `${target.path} keeps its own preimage`);
      assert.equal(target.changed, false, `${target.path} must not drift when Codex is activated`);
    }
    assert.deepEqual(plan.changes.map((change) => change.path).sort(), [...codexTierPaths].sort(), "only the Codex targets change");
    assert.deepEqual(plan.targets.filter((target) => target.path === "pipeline.user.yaml").map((target) => target.changed), [false]);
    assert.ok(plan.decisionConflicts.every((conflict) => conflict.target.startsWith(".codex/")), "no model decision is owed for a baseline target");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    assert.deepEqual(bytes(), baselines, "the existing baselines are byte-identical after activation");
    for (const path of codexTierPaths) assert.equal(existsSync(join(root, path)), true, `${path} is written`);
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

record("C34: a Gemini-3-pinned project migrates pin and default Antigravity cells to Gemini 4 while keeping custom overrides and open split packets intact", () => {
  const GEMINI3_PIN = "4514c3fd02184102b46206a5e01ce6eab4edbc6756206fab3aeab47287ed9ea7";
  const intent = v3Intent();
  intent.core_registry_sha256 = GEMINI3_PIN;
  intent.routing.profiles.epic.design_phase.antigravity.selector = { kind: "model-id", value: "gemini-3.1-pro-high" };
  intent.routing.profiles.feature.design_phase.antigravity.selector = { kind: "model-id", value: "gemini-3.1-pro-high" };
  intent.routing.profiles.epic.execution_phase.antigravity.selector = { kind: "model-id", value: "gemini-3.8-flash-high" };
  intent.routing.duties.advisory.antigravity.selector = { kind: "model-id", value: "gemini-3.1-pro-high" };
  intent.routing.duties.implement.antigravity.selector = { kind: "model-id", value: "gemini-3.8-flash-medium" };
  intent.routing.duties.implement.antigravity.effort = "medium";
  intent.routing.duties.mechanic.antigravity.selector = { kind: "model-id", value: "gemini-3.8-flash-low" };
  // Custom non-default user override on read.antigravity must survive untouched:
  intent.routing.duties.read.antigravity.selector = { kind: "model-id", value: "gemini-3.8-flash-low" };
  intent.routing.duties.read.antigravity.effort = "low";
  const root = fixture(yaml(intent));
  try {
    mkdirSync(join(root, ".git", "agent-pipeline", "critic-packets", "a".repeat(32)), { recursive: true });
    writeFileSync(join(root, ".git", "agent-pipeline", "critic-packets", "a".repeat(32), "split.json"), '{"entries":["e1","e2"]}\n');
    const inspection = inspectRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(inspection.status, "ready");
    assert.equal(inspection.sourceKind, "v3-refresh");
    const plan = planRunnerProfileMigrationV3({ rootDir: root });
    assert.equal(plan.status, "ready");
    assert.equal(applyRunnerProfileMigrationV3(plan, { rootDir: root, activate: true }).status, "applied");
    const upgraded = parseYaml(readFileSync(join(root, "pipeline.user.yaml"), "utf8"));
    assert.equal(upgraded.core_registry_sha256, RUNNER_PROFILES_V3_REGISTRY_SHA256);
    assert.equal(upgraded.routing.profiles.epic.design_phase.antigravity.selector.value, "gemini-4-carbon-high");
    assert.equal(upgraded.routing.profiles.epic.execution_phase.antigravity.selector.value, "gemini-4-neon-high");
    assert.equal(upgraded.routing.duties.advisory.antigravity.selector.value, "gemini-4-carbon-high");
    assert.equal(upgraded.routing.duties.implement.antigravity.selector.value, "gemini-4-hydrogen-high");
    assert.equal(upgraded.routing.duties.implement.antigravity.effort, "high");
    assert.equal(upgraded.routing.duties.mechanic.antigravity.selector.value, "gemini-4-hydrogen-low");
    assert.equal(upgraded.routing.duties.read.antigravity.selector.value, "gemini-3.8-flash-low", "custom project override preserved");
    assert.equal(upgraded.routing.duties.read.antigravity.effort, "low");
    assert.equal(existsSync(join(root, ".git", "agent-pipeline", "critic-packets", "a".repeat(32), "split.json")), true, "open split packet untouched");
    assert.equal(planRunnerProfileMigrationV3({ rootDir: root }).status, "noop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// QG-04 restated (C20 G20-44): 60 -> 61, the known-older-registry refresh case was added; no case removed.
// QG-04 restated (C23): 61 -> 63, two additive-refresh cases were added (a refresh keeps changed values and fills a removed cell; a
// valid project that differs from the registry is not rewritten); no case removed.
// QG-04 restated (C34): 63 -> 64, added Gemini 3 -> Gemini 4 pin + default-cell migration with open split packet preservation.
assert.equal(cases.length, 64, "the complete runner profile migration corpus must be registered before execution begins");
const completionFd = process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD === undefined
  ? openSync(devNull, "w")
  : Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD);
registerTestCaseCompletion({
  cases: cases,
  fd: completionFd,
  maxBytes: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_MAX_BYTES ?? "65536"),
});
