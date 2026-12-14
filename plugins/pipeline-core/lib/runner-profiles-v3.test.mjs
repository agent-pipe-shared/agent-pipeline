#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as profiles from "./runner-profiles-v3.mjs";
import {
  loadPipelineUserV3Schema,
  loadRunnerProfilesV3Registry,
  validatePipelineUserV3,
  validateRunnerProfilesV3Registry,
} from "./runner-profiles-v3.mjs";

const registry = loadRunnerProfilesV3Registry();
function clone(value) { return JSON.parse(JSON.stringify(value)); }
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
    session: { keep_awake: true },
    critic_export: clone(registry.criticExportPolicy),
  };
}
function has(result, path, code) { return result.errors.some((entry) => entry.path === path && entry.code === code); }

const cases = [
  ["schema names V3", () => assert.equal(loadPipelineUserV3Schema().$id, "pipeline.user.v3")],
  ["committed V3 registry is accepted", () => assert.equal(validateRunnerProfilesV3Registry(registry).ok, true)],
  ["registered profile and duty defaults match the approved matrix", () => {
    const route = (cell) => `${cell.selector.value} / ${cell.effort}`;
    assert.deepEqual({
      "epic.design.codex": route(registry.profiles.epic.design_phase.codex),
      "epic.design.claude": route(registry.profiles.epic.design_phase.claude),
      "epic.design.antigravity": route(registry.profiles.epic.design_phase.antigravity),
      "epic.execution.codex": route(registry.profiles.epic.execution_phase.codex),
      "epic.execution.claude": route(registry.profiles.epic.execution_phase.claude),
      "epic.execution.antigravity": route(registry.profiles.epic.execution_phase.antigravity),
      "feature.design.codex": route(registry.profiles.feature.design_phase.codex),
      "feature.design.claude": route(registry.profiles.feature.design_phase.claude),
      "feature.design.antigravity": route(registry.profiles.feature.design_phase.antigravity),
      "feature.execution.codex": route(registry.profiles.feature.execution_phase.codex),
      "feature.execution.claude": route(registry.profiles.feature.execution_phase.claude),
      "feature.execution.antigravity": route(registry.profiles.feature.execution_phase.antigravity),
      "mini.design.codex": route(registry.profiles.mini.design_phase.codex),
      "mini.design.claude": route(registry.profiles.mini.design_phase.claude),
      "mini.design.antigravity": route(registry.profiles.mini.design_phase.antigravity),
      "mini.execution.codex": route(registry.profiles.mini.execution_phase.codex),
      "mini.execution.claude": route(registry.profiles.mini.execution_phase.claude),
      "mini.execution.antigravity": route(registry.profiles.mini.execution_phase.antigravity),
      "advisory.codex": route(registry.duties.advisory.codex),
      "advisory.claude": route(registry.duties.advisory.claude),
      "advisory.antigravity": route(registry.duties.advisory.antigravity),
      "advisory.claude.consult": route(registry.duties.advisory.claude.fallbacks[0]),
      "critic-high-risk.codex": route(registry.duties.critic_high_risk.codex),
      "critic-high-risk.claude": route(registry.duties.critic_high_risk.claude),
      "critic-high-risk.antigravity": route(registry.duties.critic_high_risk.antigravity),
      "critic-normal.codex": route(registry.duties.critic_normal.codex),
      "critic-normal.claude": route(registry.duties.critic_normal.claude),
      "critic-normal.antigravity": route(registry.duties.critic_normal.antigravity),
      "deep.codex": route(registry.duties.deep.codex),
      "deep.claude": route(registry.duties.deep.claude),
      "deep.antigravity": route(registry.duties.deep.antigravity),
      "implement.codex": route(registry.duties.implement.codex),
      "implement.claude": route(registry.duties.implement.claude),
      "implement.antigravity": route(registry.duties.implement.antigravity),
      "mechanic.codex": route(registry.duties.mechanic.codex),
      "mechanic.claude": route(registry.duties.mechanic.claude),
      "mechanic.antigravity": route(registry.duties.mechanic.antigravity),
      "readiness.codex": route(registry.duties.readiness.codex),
      "readiness.claude": route(registry.duties.readiness.claude),
      "readiness.antigravity": route(registry.duties.readiness.antigravity),
      "read.codex": route(registry.duties.read.codex),
      "read.claude": route(registry.duties.read.claude),
      "read.antigravity": route(registry.duties.read.antigravity),
      "test-author.codex": route(registry.duties.test_author.codex),
      "test-author.claude": route(registry.duties.test_author.claude),
      "test-author.antigravity": route(registry.duties.test_author.antigravity),
    }, {
      "epic.design.codex": "gpt-6-sol / xhigh", "epic.design.claude": "opus / xhigh",
      // QG-04 restated (C34, PO tile 2026-11-21): the Antigravity routes move to Gemini 4 (gemini-3.1-pro is no longer offered by `agy models`):
      // design and advisory Carbon, the main session's execution and the deep, test-author and readiness duties Neon, implement, mechanic and read Hydrogen.
      "epic.design.antigravity": "gemini-4-carbon-high / high",
      "epic.execution.codex": "gpt-6-sol / medium", "epic.execution.claude": "opus / medium",
      "epic.execution.antigravity": "gemini-4-neon-high / high",
      "feature.design.codex": "gpt-6-sol / high", "feature.design.claude": "opus / high",
      "feature.design.antigravity": "gemini-4-carbon-high / high",
      "feature.execution.codex": "gpt-6-sol / medium", "feature.execution.claude": "opus / medium",
      "feature.execution.antigravity": "gemini-4-neon-high / high",
      "mini.design.codex": "gpt-6-sol / medium", "mini.design.claude": "opus / medium",
      "mini.design.antigravity": "gemini-4-neon-high / high",
      "mini.execution.codex": "gpt-6-sol / medium", "mini.execution.claude": "opus / medium",
      "mini.execution.antigravity": "gemini-4-neon-high / high",
      "advisory.codex": "gpt-6-sol / max", "advisory.claude": "opus / not-applicable",
      "advisory.antigravity": "gemini-4-carbon-high / high",
      "advisory.claude.consult": "opus / xhigh",
      "critic-high-risk.codex": "gpt-6-sol / xhigh", "critic-high-risk.claude": "opus / xhigh",
      // C78 W4b-1 (PO Decision 1A revised 2026-12-06): explicit Gemini 4 Neon/Carbon routes instead of inherit; Codex critic_high_risk effort xhigh.
      "critic-high-risk.antigravity": "gemini-4-carbon-high / high",
      "critic-normal.codex": "gpt-6-sol / medium", "critic-normal.claude": "sonnet / high",
      "critic-normal.antigravity": "gemini-4-neon-high / high",
      // QG-04 restated (C23, PO tile 2026-11-09, D184): the shipped default effort of the Claude deep duty is high (was medium). A
      // project keeps its own value; this pin is the seed a new project starts from.
      "deep.codex": "gpt-6-sol / medium", "deep.claude": "sonnet / high",
      "deep.antigravity": "gemini-4-neon-high / high",
      // QG-04 restated (C108, PO decision 2026-12-14 Option A): Codex implement and mechanic defaults move from high to medium
      // for parity with Claude sonnet / medium (Run 103 Codex Goldfish median 7.4 min vs Claude 1.3 min; Critic routes unchanged).
      "implement.codex": "gpt-6-luna / medium", "implement.claude": "sonnet / medium",
      "implement.antigravity": "gemini-4-hydrogen-high / high",
      "mechanic.codex": "gpt-6-luna / medium", "mechanic.claude": "haiku / high",
      "mechanic.antigravity": "gemini-4-hydrogen-low / low", // G20-43: mechanic = the low variant of the implement family
      "readiness.codex": "gpt-6-luna / high", "readiness.claude": "sonnet / high",
      "readiness.antigravity": "gemini-4-neon-high / high",
      "read.codex": "gpt-6-luna / medium", "read.claude": "haiku / medium",
      "read.antigravity": "gemini-4-hydrogen-medium / medium",
      "test-author.codex": "gpt-6-sol / medium", "test-author.claude": "opus / medium",
      "test-author.antigravity": "gemini-4-neon-high / high",
    });
  }],
  ["complete V3 intent is accepted", () => assert.equal(validatePipelineUserV3(completeIntent()).ok, true)],
  ["advisory is a duty, not a profile phase", () => {
    const value = completeIntent(); value.routing.profiles.epic.advisory = clone(value.routing.duties.advisory);
    const checked = validatePipelineUserV3(value); assert.equal(checked.ok, false); assert.ok(has(checked, "$.routing.profiles.epic.advisory", "additional_property"));
  }],
  ["legacy design profile is rejected", () => {
    const value = completeIntent(); value.routing.profiles.design = clone(value.routing.profiles.epic);
    const checked = validatePipelineUserV3(value); assert.equal(checked.ok, false); assert.ok(has(checked, "$.routing.profiles.design", "additional_property"));
  }],
  ["mini cannot enable advisory", () => {
    const value = completeIntent(); value.routing.duties.advisory.eligibility.mini = "required";
    const checked = validatePipelineUserV3(value); assert.equal(checked.ok, false); assert.ok(has(checked, "$.routing.duties.advisory.eligibility.mini", "frozen_mapping"));
  }],
  ["Claude fallback route is fixed", () => {
    const value = completeIntent(); value.routing.duties.advisory.claude.fallbacks[0].selector.value = "sonnet";
    const checked = validatePipelineUserV3(value); assert.equal(checked.ok, false); assert.ok(checked.errors.some((entry) => entry.path.startsWith("$.routing.duties.advisory.claude.fallbacks")));
  }],
  ["Codex advisory selected-sandbox host-consult cell is frozen", () => {
    const cell = completeIntent().routing.duties.advisory.codex;
    assert.deepEqual(cell, { adapter: "host-consult", effort: "max", evidence: "advisory-receipt", isolation: "selected-sandbox-network-open-read-only", runner: "codex", selector: { kind: "model-id", value: "gpt-6-sol" }, state: "default", status: "pipeline.codex-sandbox-execution-receipt.v1" });
    const value = completeIntent(); value.routing.duties.advisory.codex.selector.value = "gpt-5.6-terra";
    const checked = validatePipelineUserV3(value); assert.equal(checked.ok, false); assert.ok(has(checked, "$.routing.duties.advisory.codex.selector.value", "frozen_mapping"));
  }],
  ["every schema-defined nested object is closed", () => {
    const value = completeIntent();
    value.language.extra = "de";
    value.runners.extra = true;
    value.routing.extra = {};
    value.usage.extra = "none";
    value.autonomy.extra = 1;
    value.gates.extra = "warn";
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, false);
    for (const path of ["$.language.extra", "$.runners.extra", "$.routing.extra", "$.usage.extra", "$.autonomy.extra", "$.gates.extra"]) {
      assert.ok(has(checked, path, "additional_property"), `missing closed-object error for ${path}`);
    }
  }],
  ["runner allowlist, cardinality, uniqueness, and enabled default are enforced", () => {
    for (const enabled of [[], ["claude", "claude"], ["claude", "codex", "claude"], ["claude", "unknown_runner"], ["claude", "codex", "antigravity", "extra"]]) {
      const value = completeIntent(); value.runners.enabled = enabled;
      const checked = validatePipelineUserV3(value);
      assert.equal(checked.ok, false, `unexpected acceptance for ${JSON.stringify(enabled)}`);
      assert.ok(has(checked, "$.runners", "contract"));
    }
    const value = completeIntent(); value.runners.enabled = ["claude"]; value.runners.default = "codex";
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, false); assert.ok(has(checked, "$.runners", "contract"));

    const agyEnabled = completeIntent();
    agyEnabled.runners.enabled = ["claude", "codex", "antigravity"];
    agyEnabled.runners.default = "antigravity";
    assert.equal(validatePipelineUserV3(agyEnabled).ok, true);
  }],
  ["normal and high-risk Antigravity and Codex Critic use registered routes", () => {
    const codexRoute = registry.duties.critic_normal.codex;
    assert.equal(codexRoute.selector.value, "gpt-6-sol");
    assert.equal(codexRoute.effort, "medium");

    const codexHighRisk = registry.duties.critic_high_risk.codex;
    assert.equal(codexHighRisk.selector.value, "gpt-6-sol");
    assert.equal(codexHighRisk.effort, "xhigh");

    const agyRoute = registry.duties.critic_normal.antigravity;
    // C78 W4b-1 (PO Decision 1A revised 2026-12-06): explicit Gemini 4 Neon/Carbon routes instead of inherit.
    assert.equal(agyRoute.selector.kind, "model-id");
    assert.equal(agyRoute.selector.value, "gemini-4-neon-high");
    assert.equal(agyRoute.effort, "high");

    const agyHighRisk = registry.duties.critic_high_risk.antigravity;
    assert.equal(agyHighRisk.selector.kind, "model-id");
    assert.equal(agyHighRisk.selector.value, "gemini-4-carbon-high");
    assert.equal(agyHighRisk.effort, "high");
  }],
  ["keep-awake accepts only its explicit boolean and legacy V3 absence remains compatible", () => {
    const enabled = completeIntent();
    assert.equal(validatePipelineUserV3(enabled).ok, true);
    const legacy = completeIntent(); delete legacy.session;
    assert.equal(validatePipelineUserV3(legacy).ok, true);
    const malformed = completeIntent(); malformed.session = { keep_awake: true, command: "never" };
    const checked = validatePipelineUserV3(malformed);
    assert.equal(checked.ok, false); assert.ok(has(checked, "$.session.command", "additional_property"));
  }],
  ["C29e T10: parallel_reminder_every is an optional integer 0..1000 next to keep_awake", () => {
    for (const every of [0, 1, 25, 1000]) {
      const intent = completeIntent(); intent.session = { keep_awake: false, parallel_reminder_every: every };
      assert.equal(validatePipelineUserV3(intent).ok, true, `accepts ${every}`);
    }
    for (const bad of [-1, 1001, 2.5, "25", true, null]) {
      const intent = completeIntent(); intent.session = { keep_awake: false, parallel_reminder_every: bad };
      const checked = validatePipelineUserV3(intent);
      assert.equal(checked.ok, false, `refuses ${JSON.stringify(bad)}`);
      assert.ok(has(checked, "$.session.parallel_reminder_every", "type"));
    }
    const onlyEvery = completeIntent(); onlyEvery.session = { parallel_reminder_every: 10 };
    assert.equal(validatePipelineUserV3(onlyEvery).ok, false, "keep_awake stays required");
  }],
  ["advisor export consent is an optional closed public-safe V3 authority", () => {
    const schema = loadPipelineUserV3Schema();
    assert.deepEqual(schema.properties.advisor_export, { "$ref": "#/$defs/advisor_export" });
    assert.deepEqual(schema.$defs.advisor_export, {
      type: "object",
      required: ["consent"],
      additionalProperties: false,
      properties: { consent: { enum: ["approved", "declined"] } },
    });
  }],
  ["missing advisor export consent remains valid and leaves advisory disabled", () => {
    const checked = validatePipelineUserV3(completeIntent());
    assert.equal(checked.ok, true);
    assert.deepEqual(checked.advisoryExport, { consent: "missing", enabled: false });
  }],
  ["declined advisor export consent resolves advisory disabled", () => {
    const value = completeIntent(); value.advisor_export = { consent: "declined" };
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, true);
    assert.deepEqual(checked.advisoryExport, { consent: "declined", enabled: false });
  }],
  ["approved advisor export consent enables advisory explicitly", () => {
    const value = completeIntent(); value.advisor_export = { consent: "approved" };
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, true);
    assert.deepEqual(checked.advisoryExport, { consent: "approved", enabled: true });
  }],
  ["registry cannot reintroduce profile advisory", () => {
    const value = clone(registry); value.phases.push("advisory");
    const checked = validateRunnerProfilesV3Registry(value); assert.equal(checked.ok, false); assert.ok(has(checked, "$.phases", "frozen_mapping"));
  }],
  ["registry cannot silently change host-consult runner", () => {
    const value = clone(registry); value.duties.advisory.codex.runner = "claude";
    const checked = validateRunnerProfilesV3Registry(value); assert.equal(checked.ok, false); assert.ok(has(checked, "$.duties.advisory.codex.runner", "frozen_mapping"));
  }],
  // WP5-phx2-rework-1 F1: the closed-`gates`-object optional-key list must actually admit
  // `gates.push_external_ledger`, or the opt-in key the PHX-2 design's whole rollout mechanism
  // depends on (§5) makes every pipeline.user.yaml that sets it invalid.
  ["gates.push_external_ledger accepts required/off, absence stays valid, other values are rejected", () => {
    assert.equal(validatePipelineUserV3(completeIntent()).ok, true); // absent -> still valid
    for (const valid of ["required", "off"]) {
      const value = completeIntent(); value.gates.push_external_ledger = valid;
      const checked = validatePipelineUserV3(value);
      assert.equal(checked.ok, true, `push_external_ledger: ${valid} unexpectedly rejected`);
      assert.ok(!has(checked, "$.gates.push_external_ledger", "additional_property"));
    }
    const value = completeIntent(); value.gates.push_external_ledger = "sometimes";
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, false);
    assert.ok(has(checked, "$.gates.push_external_ledger", "contract"));
  }],
  ["gates.human_approval accepts signature/chat, absence stays valid, other values are rejected", () => {
    assert.equal(validatePipelineUserV3(completeIntent()).ok, true); // absent -> still valid
    for (const valid of ["signature", "chat"]) {
      const value = completeIntent(); value.gates.human_approval = valid;
      const checked = validatePipelineUserV3(value);
      assert.equal(checked.ok, true, `human_approval: ${valid} unexpectedly rejected`);
      assert.ok(!has(checked, "$.gates.human_approval", "additional_property"));
    }
    const value = completeIntent(); value.gates.human_approval = "sometimes";
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, false);
    assert.ok(has(checked, "$.gates.human_approval", "contract"));
  }],
  // PHX-WP-PAC08 (ADR-0056's 2026-08-11 Follow-up): the closed-`gates`-object optional-key
  // list must admit `gates.reconcile_approval` with the same enum as `push_approval`.
  ["gates.reconcile_approval accepts signature/chat, absence stays valid, other values are rejected", () => {
    assert.equal(validatePipelineUserV3(completeIntent()).ok, true); // absent -> still valid
    for (const valid of ["signature", "chat"]) {
      const value = completeIntent(); value.gates.reconcile_approval = valid;
      const checked = validatePipelineUserV3(value);
      assert.equal(checked.ok, true, `reconcile_approval: ${valid} unexpectedly rejected`);
      assert.ok(!has(checked, "$.gates.reconcile_approval", "additional_property"));
    }
    const value = completeIntent(); value.gates.reconcile_approval = "sometimes";
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, false);
    assert.ok(has(checked, "$.gates.reconcile_approval", "contract"));
  }],
  ["C102-W5: gates.signature_wait accepts auto/off, absence stays valid, other values are rejected with contract error", () => {
    assert.deepEqual(profiles.SIGNATURE_WAIT_MODES, ["auto", "off"]);
    assert.equal(Object.isFrozen(profiles.SIGNATURE_WAIT_MODES), true);
    assert.equal(validatePipelineUserV3(completeIntent()).ok, true); // absent -> still valid
    for (const valid of ["auto", "off"]) {
      const value = completeIntent(); value.gates.signature_wait = valid;
      const checked = validatePipelineUserV3(value);
      assert.equal(checked.ok, true, `signature_wait: ${valid} unexpectedly rejected`);
      assert.ok(!has(checked, "$.gates.signature_wait", "additional_property"));
    }
    for (const bad of ["sometimes", "manual", true, 1, null]) {
      const value = completeIntent(); value.gates.signature_wait = bad;
      const checked = validatePipelineUserV3(value);
      assert.equal(checked.ok, false, `signature_wait: ${JSON.stringify(bad)} unexpectedly accepted`);
      assert.ok(has(checked, "$.gates.signature_wait", "contract"));
      assert.ok(checked.errors.some((entry) => entry.path === "$.gates.signature_wait" && entry.message === "signature_wait must be one of auto, off"));
    }
  }],
  // C23 (draft ADR "a project's pipeline.user.yaml owns its routing", decisions 1-4): the routing of a project is validated by
  // shape only; any model id or alias and any listed effort is valid, the closed sets of duties, runners and keys stay closed.
  ["a project with a changed effort and a changed model id validates", () => {
    const value = completeIntent();
    value.routing.duties.deep.claude.effort = "xhigh";
    value.routing.duties.mechanic.claude.selector = { kind: "model-id", value: "claude-haiku-9" };
    value.routing.duties.implement.codex.selector = { kind: "alias", value: "any-alias-the-project-names" };
    value.routing.profiles.mini.execution_phase.codex.effort = "low";
    const checked = validatePipelineUserV3(value);
    assert.equal(checked.ok, true, JSON.stringify(checked.errors));
  }],
  ["a project value equal to the previous shipped registry stays valid", () => {
    const value = completeIntent();
    value.routing.duties.deep.claude.effort = "medium";
    assert.equal(validatePipelineUserV3(value).ok, true);
    value.routing.duties.deep.claude.effort = "high";
    assert.equal(validatePipelineUserV3(value).ok, true);
  }],
  ["the shape of a project's routing stays closed", () => {
    const unknownDuty = completeIntent(); unknownDuty.routing.duties.invented = clone(unknownDuty.routing.duties.implement);
    assert.ok(has(validatePipelineUserV3(unknownDuty), "$.routing.duties.invented", "additional_property"));
    const unknownRunner = completeIntent(); unknownRunner.routing.duties.deep.invented = clone(unknownRunner.routing.duties.deep.claude);
    assert.ok(has(validatePipelineUserV3(unknownRunner), "$.routing.duties.deep.invented", "additional_property"));
    const extraKey = completeIntent(); extraKey.routing.duties.deep.claude.extra = "x";
    assert.ok(has(validatePipelineUserV3(extraKey), "$.routing.duties.deep.claude.extra", "additional_property"));
    const missingKey = completeIntent(); delete missingKey.routing.duties.deep.claude.effort;
    assert.ok(has(validatePipelineUserV3(missingKey), "$.routing.duties.deep.claude.effort", "required"));
    const badEffort = completeIntent(); badEffort.routing.duties.deep.claude.effort = "turbo";
    assert.ok(has(validatePipelineUserV3(badEffort), "$.routing.duties.deep.claude.effort", "enum"));
    const badState = completeIntent(); badState.routing.duties.deep.claude.state = "maybe";
    assert.ok(has(validatePipelineUserV3(badState), "$.routing.duties.deep.claude.state", "enum"));
    const badKind = completeIntent(); badKind.routing.duties.deep.claude.selector.kind = "guess";
    assert.ok(has(validatePipelineUserV3(badKind), "$.routing.duties.deep.claude.selector.kind", "enum"));
    const emptyValue = completeIntent(); emptyValue.routing.duties.deep.claude.selector.value = "";
    assert.ok(has(validatePipelineUserV3(emptyValue), "$.routing.duties.deep.claude.selector.value", "type"));
    const missingDuty = completeIntent(); delete missingDuty.routing.duties.deep;
    assert.ok(has(validatePipelineUserV3(missingDuty), "$.routing.duties.deep", "required"));
    const profileCell = completeIntent(); profileCell.routing.profiles.epic.design_phase.codex.effort = "turbo";
    assert.ok(has(validatePipelineUserV3(profileCell), "$.routing.profiles.epic.design_phase.codex.effort", "enum"));
  }],
  ["the critic export policy stays exactly the registry's", () => {
    const value = completeIntent(); value.critic_export = { ...value.critic_export, extra: true };
    assert.equal(validatePipelineUserV3(value).ok, false);
  }],
  ["the reader returns the project's own routing, and falls back to the registry with a visible warning", () => {
    const render = (value, indent = "") => Object.keys(value).map((key) => {
      const item = value[key];
      if (Array.isArray(item)) return item.length === 0 ? `${indent}${key}: []\n` : `${indent}${key}:\n${item.map((entry) => (entry !== null && typeof entry === "object"
        ? `${indent}  -\n${render(entry, `${indent}    `)}` : `${indent}  - ${JSON.stringify(entry)}\n`)).join("")}`;
      return item !== null && typeof item === "object" ? `${indent}${key}:\n${render(item, `${indent}  `)}` : `${indent}${key}: ${JSON.stringify(item)}\n`;
    }).join("");
    const root = mkdtempSync(join(tmpdir(), "c23-reader-"));
    try {
      const warnings = [];
      const absent = profiles.readProjectRouting(root);
      assert.equal(absent.source, "registry");
      assert.ok(absent.warnings.length > 0);
      assert.deepEqual(absent.routing, { profiles: registry.profiles, duties: registry.duties });

      const changed = completeIntent();
      changed.core_registry_sha256 = profiles.RUNNER_PROFILES_V3_REGISTRY_SHA256;
      changed.routing.duties.deep.claude.effort = "xhigh";
      changed.routing.duties.mechanic.claude.selector = { kind: "model-id", value: "claude-haiku-9" };
      writeFileSync(join(root, "pipeline.user.yaml"), render(changed));
      const project = profiles.readProjectRouting(root);
      assert.equal(project.source, "project");
      assert.deepEqual(project.warnings, []);
      assert.equal(project.routing.duties.deep.claude.effort, "xhigh");
      assert.equal(project.routing.duties.mechanic.claude.selector.value, "claude-haiku-9");
      const merged = profiles.loadProjectRoutingRegistry(root, { warn: (text) => warnings.push(text) });
      assert.equal(merged.duties.deep.claude.effort, "xhigh");
      assert.deepEqual(merged.criticExportPolicy, registry.criticExportPolicy);
      assert.deepEqual(warnings, []);

      const invalid = clone(changed); invalid.routing.duties.deep.claude.effort = "turbo";
      writeFileSync(join(root, "pipeline.user.yaml"), render(invalid));
      const fallback = profiles.readProjectRouting(root);
      assert.equal(fallback.source, "registry");
      assert.ok(fallback.warnings.length > 0);
      assert.equal(fallback.routing.duties.deep.claude.effort, registry.duties.deep.claude.effort);
      profiles.loadProjectRoutingRegistry(root, { warn: (text) => warnings.push(text) });
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /pipeline\.user\.yaml/u);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }],
  ["the reader joins a backslash drive-letter root to the project file", () => {
    let seen = null;
    const result = profiles.readProjectRouting("C:\\work\\project", { readText: (path) => { seen = path; throw new Error("not here"); } });
    assert.match(String(seen), /^C:\\work\\project[\\/]pipeline\.user\.yaml$/u);
    assert.equal(result.source, "registry");
  }],
  ["the shipped default for the Claude deep duty is high", () => {
    assert.equal(registry.duties.deep.claude.effort, "high");
  }],
];

let passed = 0;
for (const [name, run] of cases) {
  try { run(); passed += 1; console.log(`PASS  ${name}`); }
  catch (error) { console.log(`FAIL  ${name} -- ${error instanceof Error ? error.message : String(error)}`); }
}
console.log(`\n${passed}/${cases.length} cases passed.`);
if (passed !== cases.length) process.exitCode = 1;
