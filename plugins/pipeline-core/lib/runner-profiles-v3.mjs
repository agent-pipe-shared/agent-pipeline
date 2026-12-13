// SPDX-License-Identifier: SUL-1.0

/**
 * Closed validator for the V3 runner-neutral advisory contract.
 *
 * V3 intentionally does not interpret advisory as a profile phase.  It is a
 * duty with a profile eligibility policy, so a project cannot turn an epic
 * advisory request into a different runner/profile route by editing one cell.
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { validateHumanDecisionLabel } from "./human-role-labels.mjs";
import { parseYaml } from "./yaml-lite.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = join(HERE, "..", "config");
const SCRIPTS_DIR = join(HERE, "..", "scripts");
const REGISTRY_PATH = join(CONFIG_DIR, "runner-profiles-v3.json");
const USER_SCHEMA_PATH = join(SCRIPTS_DIR, "pipeline-user-v3.schema.json");
const MAX_ERRORS = 100;
const PROJECT_USER_FILE = "pipeline.user.yaml";

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

const FROZEN_REGISTRY = freeze(readJson(REGISTRY_PATH));
const REGISTRY_SHA256 = createHash("sha256").update(readFileSync(REGISTRY_PATH)).digest("hex");
const USER_SCHEMA = freeze(readJson(USER_SCHEMA_PATH));

export const RUNNER_PROFILES_V3_REGISTRY_PATH = REGISTRY_PATH;
export const PIPELINE_USER_V3_SCHEMA_PATH = USER_SCHEMA_PATH;
export const RUNNER_PROFILES_V3_REGISTRY_SHA256 = REGISTRY_SHA256;
/**
 * How a human clears the push gate (ADR-0056).
 *
 * `signature` — a detached Ed25519 proof, private key outside the repository. The
 *   agent can build the intent but cannot produce the proof. Fail-closed default.
 * `chat` — the human clears it in-session by running the approval themselves. Still
 *   bound to the exact candidate commit, so it never carries to the next one, but it
 *   is an attribution record and NOT cryptographic proof; the recorded approval says
 *   so on its face.
 */
export const PUSH_APPROVAL_MODES = Object.freeze(["signature", "chat"]);
/**
 * Whether the agent automatically waits for a human-signed proof file (`auto`,
 * Signature Waiter v2 default) or relies on a PO chat reply (`off`).
 */
export const SIGNATURE_WAIT_MODES = Object.freeze(["auto", "off"]);

export function loadRunnerProfilesV3Registry(path = REGISTRY_PATH) {
  return clone(readJson(path));
}

export function loadPipelineUserV3Schema(path = USER_SCHEMA_PATH) {
  return clone(readJson(path));
}

export function registeredRouting(registry = FROZEN_REGISTRY) {
  return { profiles: clone(registry.profiles), duties: clone(registry.duties) };
}

export function registeredCriticExportPolicy(registry = FROZEN_REGISTRY) {
  return clone(registry.criticExportPolicy);
}

/**
 * Add the cells of the registry that a project's routing lacks, and change nothing the project holds. The advisory duty keeps its
 * own frozen contract (the validator compares it exactly), so it is the one duty restored from the registry. Pure.
 */
export function fillAbsentRouting(current, registry = FROZEN_REGISTRY) {
  const seed = registeredRouting(registry);
  if (!isObject(current)) return seed;
  const merge = (held, base, levels) => {
    if (held === undefined) return clone(base);
    if (levels === 0 || !isObject(held) || !isObject(base)) return held;
    const merged = { ...held };
    for (const key of Object.keys(base)) merged[key] = merge(held[key], base[key], levels - 1);
    return merged;
  };
  const duties = merge(current.duties, seed.duties, 2);
  if (isObject(duties) && Object.hasOwn(seed.duties, "advisory")) duties.advisory = clone(seed.duties.advisory);
  return { ...current, profiles: merge(current.profiles, seed.profiles, 3), duties };
}

/**
 * Core-owned V3 source surfaces: top-level `pipeline.user.v3` keys a recovery refresh may fill from the registry.
 * `critic_export` is compared exactly against the frozen registry by the validator, so it is Core-owned by construction and is
 * refreshed wholesale. `routing` is project-owned (draft ADR "a project's pipeline.user.yaml owns its routing"): the validator
 * checks its shape only, and the refresh fills absent cells through `refresh` and never overwrites a value the project holds. This
 * table is the single source `refreshKnownV3RegistryDelta()` in runner-profile-migration-v3.mjs drives its recovery refresh from,
 * by iteration -- adding a future Core-owned surface needs exactly one new entry here, never a new branch in that function.
 */
export const CORE_OWNED_V3_SURFACES = Object.freeze([
  Object.freeze({
    path: "routing",
    registryValue: registeredRouting,
    // Additive: the project's own value wins, only absent duties, profiles and runner cells are filled. An absent and a
    // present-but-incomplete `routing` key are reported under the same compatibility-delta name.
    refresh: fillAbsentRouting,
    absentDelta: Object.freeze({ name: "closed-v3-routing-registry-refresh", from: "previous-public-core-registry", to: "current-public-core-registry" }),
    staleDelta: Object.freeze({ name: "closed-v3-routing-registry-refresh", from: "previous-public-core-registry", to: "current-public-core-registry" }),
  }),
  Object.freeze({
    path: "critic_export",
    registryValue: registeredCriticExportPolicy,
    // Unlike routing, an absent and a stale `critic_export` are two distinct
    // recoverable events: the first is a project that predates the export
    // policy entirely, the second is one that has merely fallen behind the
    // current registry. Reporting them under one name would make a
    // re-validation failure caused by either look identical to the other.
    absentDelta: Object.freeze({ name: "closed-critic-export-policy", from: "absent/default-deny", to: "digest-bound-allowlist" }),
    staleDelta: Object.freeze({ name: "closed-critic-export-policy-refresh", from: "previous-public-core-registry", to: "current-public-core-registry" }),
  }),
]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function same(left, right) {
  if (left === right) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((item, index) => same(item, right[index]));
  if (typeof left === "object") {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && same(left[key], right[key]));
  }
  return false;
}

function add(errors, path, code, message, repair) {
  if (errors.length < MAX_ERRORS) errors.push({ path, code, message, repair });
}

function compareExact(actual, expected, path, errors, code = "frozen_mapping") {
  if (same(actual, expected) || errors.length >= MAX_ERRORS) return;
  if (isObject(expected) && isObject(actual)) {
    for (const key of Object.keys(expected)) {
      if (!Object.hasOwn(actual, key)) add(errors, `${path}.${key}`, "required", "registered entry is missing", "restore every registered entry");
      else compareExact(actual[key], expected[key], `${path}.${key}`, errors, code);
    }
    for (const key of Object.keys(actual)) {
      if (!Object.hasOwn(expected, key)) add(errors, `${path}.${key}`, "additional_property", "entry is not registered", "remove the unregistered entry");
    }
    return;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    if (actual.length !== expected.length) add(errors, path, code, "array length differs from the registered contract", "restore the registered ordered fallback chain");
    expected.forEach((entry, index) => {
      if (index < actual.length) compareExact(actual[index], entry, `${path}[${index}]`, errors, code);
    });
    return;
  }
  add(errors, path, code, "value differs from the registered V3 contract", "use the registered mapping or submit a PO-approved V3 contract update");
}

function result(errors, source, extra = {}) {
  return { ok: errors.length === 0, source, errors: errors.slice(0, MAX_ERRORS), ...extra };
}

function validateAdvisorContract(value, path, errors) {
  if (!isObject(value)) {
    add(errors, path, "type", "advisory duty must be an object", "restore the registered advisory duty");
    return;
  }
  const expected = FROZEN_REGISTRY.duties.advisory;
  compareExact(value, expected, path, errors);
}

/**
 * `required` is both the must-be-present set and, together with `optional`, the
 * complete allowed set — the object stays closed either way. `optional` exists so a
 * setting can be ADDED to the contract without invalidating every pipeline.user.yaml
 * that predates it; an absent optional key means "take the documented default", never
 * "unregistered property".
 */
function validateClosedObject(value, path, required, errors, repair, optional = []) {
  if (!isObject(value)) {
    add(errors, path, "type", `${path} must be an object`, repair);
    return false;
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) add(errors, `${path}.${key}`, "required", "required property is missing", repair);
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      add(errors, `${path}.${key}`, "additional_property", "property is not part of pipeline.user.v3", "remove the unregistered property");
    }
  }
  return true;
}

/**
 * Validate the only V3 human-facing role value.  The returned diagnostic is
 * intentionally typed so callers reject the source before any runtime target
 * is read or projection is planned; this is not a normalizer.
 */
export function validatePoDisplayLabel(value) {
  const validation = validateHumanDecisionLabel(value, { path: "$.roles.po.display_label" });
  return validation.ok
    ? { ok: true, value: validation.value }
    : { ok: false, ...validation.error };
}

function validateRoles(value, errors) {
  if (!Object.hasOwn(value, "roles")) return;
  const roles = value.roles;
  if (!isObject(roles)) {
    add(errors, "$.roles", "type", "$.roles must be an object", "supply only the optional po role object");
    return;
  }
  for (const key of Object.keys(roles)) {
    if (key !== "po") add(errors, `$.roles.${key}`, "additional_property", "property is not part of pipeline.user.v3", "remove the unregistered role");
  }
  if (!Object.hasOwn(roles, "po")) return;
  if (!validateClosedObject(roles.po, "$.roles.po", ["display_label"], errors, "supply exactly one display_label for the PO role")) return;
  if (!Object.hasOwn(roles.po, "display_label")) return;
  const display = validatePoDisplayLabel(roles.po.display_label);
  if (!display.ok) add(errors, "$.roles.po.display_label", display.code, display.message, display.repair);
}

function validateSession(value, errors) {
  if (!Object.hasOwn(value, "session")) return;
  if (!validateClosedObject(value.session, "$.session", ["keep_awake"], errors, "supply the keep_awake boolean and, optionally, the parallel_reminder_every integer", ["parallel_reminder_every"])) return;
  if (typeof value.session.keep_awake !== "boolean") {
    add(errors, "$.session.keep_awake", "type", "keep_awake must be a boolean", "use true or false; commands and arguments are never configurable");
  }
  // C29e T10: how often the main session gets the parallel reminder (lib/parallel-reminder.mjs); 0 turns it off.
  if (Object.hasOwn(value.session, "parallel_reminder_every")) {
    const every = value.session.parallel_reminder_every;
    if (!Number.isSafeInteger(every) || every < 0 || every > 1000) {
      add(errors, "$.session.parallel_reminder_every", "type", "parallel_reminder_every must be an integer from 0 to 1000", "use a whole number of tool calls (default 25), or 0 to turn the reminder off");
    }
  }
}

function validateAdvisorExport(value, errors) {
  if (!Object.hasOwn(value, "advisor_export")) return { consent: "missing", enabled: false };
  const advisorExport = value.advisor_export;
  if (!validateClosedObject(advisorExport, "$.advisor_export", ["consent"], errors, "supply exactly approved or declined advisor export consent")) {
    return { consent: "invalid", enabled: false };
  }
  if (!["approved", "declined"].includes(advisorExport.consent)) {
    add(errors, "$.advisor_export.consent", "enum", "advisor export consent must be approved or declined", "use approved only after the repository owner accepts the export disclosure; otherwise use declined");
    return { consent: "invalid", enabled: false };
  }
  return { consent: advisorExport.consent, enabled: advisorExport.consent !== "declined" };
}

/** Validates a candidate against the frozen V3 registry, including advisory order. */
export function validateRunnerProfilesV3Registry(candidate, { source = "runner-profiles-v3.json" } = {}) {
  const errors = [];
  if (!isObject(candidate)) add(errors, "$", "type", "registry must be an object", "supply the committed V3 registry");
  else {
    compareExact(candidate, FROZEN_REGISTRY, "$", errors);
    if (candidate.duties?.advisory) validateAdvisorContract(candidate.duties.advisory, "$.duties.advisory", errors);
  }
  return result(errors, source);
}

function validateRoot(value, errors) {
  if (!isObject(value)) {
    add(errors, "$", "type", "configuration must be an object", "supply one pipeline.user.v3 object");
    return;
  }
  const required = ["schema", "language", "agent_runtime", "runners", "routing", "usage", "autonomy", "gates", "critic_export"];
  for (const key of required) if (!Object.hasOwn(value, key)) add(errors, `$.${key}`, "required", "required property is missing", "add the required property");
  for (const key of Object.keys(value)) if (![...required, "roles", "session", "advisor_export", "core_registry_sha256"].includes(key)) add(errors, `$.${key}`, "additional_property", "property is not part of pipeline.user.v3", "remove the unregistered property");
  if (value.schema !== "pipeline.user.v3") add(errors, "$.schema", "const", "schema must be pipeline.user.v3", "use pipeline.user.v3");
  if (Object.hasOwn(value, "core_registry_sha256") && value.core_registry_sha256 !== REGISTRY_SHA256) add(errors, "$.core_registry_sha256", "frozen_mapping", "source was produced by a different Core registry", "use a compatible installed Core; never downgrade this source with an older plugin");
  if (validateClosedObject(value.language, "$.language", ["human_facing", "agent_facing"], errors, "supply exactly both approved language values")
    && (!["de", "en"].includes(value.language.human_facing) || !["de", "en"].includes(value.language.agent_facing))) add(errors, "$.language", "contract", "language must declare approved human and agent languages", "supply both approved language values");
  if (!["claude-code", "other"].includes(value.agent_runtime)) add(errors, "$.agent_runtime", "enum", "agent runtime is not registered", "use claude-code or other");
  if (validateClosedObject(value.runners, "$.runners", ["enabled", "default"], errors, "supply exactly one valid enabled/default runner pair")) {
    const enabled = value.runners.enabled;
    if (!Array.isArray(enabled)
      || enabled.length < 1
      || enabled.length > 3
      || new Set(enabled).size !== enabled.length
      || enabled.some((runner) => !["claude", "codex", "antigravity"].includes(runner))
      || !["claude", "codex", "antigravity"].includes(value.runners.default)
      || !enabled.includes(value.runners.default)) add(errors, "$.runners", "contract", "runner declaration must contain one to three unique registered runners and its enabled default", "supply a valid enabled/default runner pair");
  }
  if (validateClosedObject(value.usage, "$.usage", ["common_projection", "raw_persistence"], errors, "restore exactly the V3 usage contract")
    && (value.usage.common_projection !== "pipeline.runner-usage.v1" || value.usage.raw_persistence !== "none")) add(errors, "$.usage", "contract", "usage persistence contract is not registered", "restore the V3 usage contract");
  if (validateClosedObject(value.autonomy, "$.autonomy", ["push_policy", "branch_model", "wip_limit"], errors, "restore exactly the registered autonomy values")
    && (!["gated", "standing-approved"].includes(value.autonomy.push_policy) || !["feature-branch", "direct-main"].includes(value.autonomy.branch_model) || !Number.isInteger(value.autonomy.wip_limit) || value.autonomy.wip_limit < 1)) add(errors, "$.autonomy", "contract", "autonomy contract is invalid", "restore registered autonomy values");
  if (validateClosedObject(value.gates, "$.gates", ["dev_plan", "push", "security", "claude_md_max_lines"], errors, "restore exactly the registered gate values", ["human_approval", "push_approval", "push_external_ledger", "reconcile_approval", "signature_wait"])
    && (!["blocking", "warn", "off"].includes(value.gates.dev_plan) || !["blocking", "warn", "off"].includes(value.gates.push) || !["blocking", "warn", "off"].includes(value.gates.security) || !Number.isInteger(value.gates.claude_md_max_lines) || value.gates.claude_md_max_lines < 1)) add(errors, "$.gates", "contract", "gate contract is invalid", "restore registered gate values");
  // How a human clears the push gate. Optional; absent means the fail-closed default
  // `signature` (ADR-0056). `gates.push` decides WHETHER the gate blocks; this decides
  // HOW a human clears it, and the two are deliberately separate settings.
  if (isObject(value.gates) && Object.hasOwn(value.gates, "push_approval")
    && !PUSH_APPROVAL_MODES.includes(value.gates.push_approval)) {
    add(errors, "$.gates.push_approval", "contract", `push_approval must be one of ${PUSH_APPROVAL_MODES.join(", ")}`, "use signature for a detached external proof, or chat for an in-session human clearance");
  }
  if (isObject(value.gates) && Object.hasOwn(value.gates, "human_approval")
    && !PUSH_APPROVAL_MODES.includes(value.gates.human_approval)) {
    add(errors, "$.gates.human_approval", "contract", `human_approval must be one of ${PUSH_APPROVAL_MODES.join(", ")}`, "use signature for detached external proofs, or chat for terminal-free attributed human approvals");
  }
  // How a human clears the feature-package-reconcile critical-action gate (ADR-0056's
  // 2026-08-11 Follow-up). Optional; same enum and same fail-closed-absent-default
  // rationale as `push_approval` above -- a separate setting because reconcile approval
  // is cleared independently of push approval.
  if (isObject(value.gates) && Object.hasOwn(value.gates, "reconcile_approval")
    && !PUSH_APPROVAL_MODES.includes(value.gates.reconcile_approval)) {
    add(errors, "$.gates.reconcile_approval", "contract", `reconcile_approval must be one of ${PUSH_APPROVAL_MODES.join(", ")}`, "use signature for a detached external proof, or chat for an in-session human clearance");
  }
  // PHX-2 additive external push-ledger opt-in (design doc
  // specs/sprint-phoenix-epic/design/phx-2-additive-ledger-authority.md §5). Optional; unlike
  // `push_approval` above, an ABSENT key means the fail-OPEN default "off" (day-one safety --
  // see external-push-ledger.mjs's header), not the fail-closed default -- so absence is not
  // validated here at all, only an explicitly present value is constrained. This is a
  // hand-inlined literal enum (not imported from external-push-ledger.mjs) to avoid a real
  // import cycle: that module already imports critical-human-proof-policy.mjs, which imports
  // PUSH_APPROVAL_MODES from this file.
  if (isObject(value.gates) && Object.hasOwn(value.gates, "push_external_ledger")
    && !["required", "off"].includes(value.gates.push_external_ledger)) {
    add(errors, "$.gates.push_external_ledger", "contract", "push_external_ledger must be one of required, off", "use required to enable the additive external push-ledger consumption check, or off to leave it disabled");
  }
  if (isObject(value.gates) && Object.hasOwn(value.gates, "signature_wait")
    && !SIGNATURE_WAIT_MODES.includes(value.gates.signature_wait)) {
    add(errors, "$.gates.signature_wait", "contract", `signature_wait must be one of ${SIGNATURE_WAIT_MODES.join(", ")}`, "use auto to let the agent wait automatically for the signed proof file, or off to wait for a PO chat reply");
  }
  validateRoles(value, errors);
  validateSession(value, errors);
  compareExact(value.critic_export, FROZEN_REGISTRY.criticExportPolicy, "$.critic_export", errors, "export_policy");
}

const ROUTE_EFFORTS = Object.freeze(["low", "medium", "high", "xhigh", "max", "not-applicable"]);
const ROUTE_STATES = Object.freeze(["default", "opt-in", "unavailable"]);
const SELECTOR_KINDS = Object.freeze(["alias", "model-id"]);

/** The key set of `actual` must be exactly the key set of `expected`; reports a missing and an unregistered key. */
function closedKeysOf(actual, expected, path, errors) {
  if (!isObject(actual)) {
    add(errors, path, "type", `${path} must be an object`, "restore the registered routing structure");
    return false;
  }
  for (const key of Object.keys(expected)) if (!Object.hasOwn(actual, key)) add(errors, `${path}.${key}`, "required", "registered entry is missing", "restore every registered entry");
  for (const key of Object.keys(actual)) if (!Object.hasOwn(expected, key)) add(errors, `${path}.${key}`, "additional_property", "entry is not registered", "remove the unregistered entry");
  return true;
}

/** One route cell: its keys stay closed, state/selector kind/effort stay enumerated, the selector value is any non-empty string. */
function validateRouteCell(cell, seed, path, errors) {
  if (!closedKeysOf(cell, seed, path, errors)) return;
  if (Object.hasOwn(cell, "state") && !ROUTE_STATES.includes(cell.state)) add(errors, `${path}.state`, "enum", `state must be one of ${ROUTE_STATES.join(", ")}`, "use a registered state");
  if (Object.hasOwn(cell, "effort") && !ROUTE_EFFORTS.includes(cell.effort)) add(errors, `${path}.effort`, "enum", `effort must be one of ${ROUTE_EFFORTS.join(", ")}`, "use a listed effort");
  if (Object.hasOwn(cell, "selector")) {
    if (closedKeysOf(cell.selector, seed.selector, `${path}.selector`, errors)) {
      if (Object.hasOwn(cell.selector, "kind") && !SELECTOR_KINDS.includes(cell.selector.kind)) add(errors, `${path}.selector.kind`, "enum", `selector kind must be one of ${SELECTOR_KINDS.join(", ")}`, "use alias or model-id");
      if (Object.hasOwn(cell.selector, "value") && (typeof cell.selector.value !== "string" || cell.selector.value.trim() === "")) add(errors, `${path}.selector.value`, "type", "selector value must be a non-empty string", "name a model id or alias");
    }
  }
  // Everything else on a cell (what happens when it is unavailable, which evidence it leaves) is not a model or an effort choice.
  for (const key of Object.keys(seed)) if (!["state", "effort", "selector"].includes(key) && Object.hasOwn(cell, key)) compareExact(cell[key], seed[key], `${path}.${key}`, errors);
}

/** Shape of a project's routing against the registry's structure; values are the project's own. Advisory keeps its frozen contract. */
function validateRoutingShape(routing, registry, errors) {
  if (closedKeysOf(routing.profiles, registry.profiles, "$.routing.profiles", errors)) {
    for (const [profile, phases] of Object.entries(registry.profiles)) {
      const path = `$.routing.profiles.${profile}`;
      if (!Object.hasOwn(routing.profiles, profile) || !closedKeysOf(routing.profiles[profile], phases, path, errors)) continue;
      for (const [phase, runners] of Object.entries(phases)) {
        if (!Object.hasOwn(routing.profiles[profile], phase) || !closedKeysOf(routing.profiles[profile][phase], runners, `${path}.${phase}`, errors)) continue;
        for (const [runner, seed] of Object.entries(runners)) {
          if (Object.hasOwn(routing.profiles[profile][phase], runner)) validateRouteCell(routing.profiles[profile][phase][runner], seed, `${path}.${phase}.${runner}`, errors);
        }
      }
    }
  }
  if (closedKeysOf(routing.duties, registry.duties, "$.routing.duties", errors)) {
    for (const [duty, runners] of Object.entries(registry.duties)) {
      const path = `$.routing.duties.${duty}`;
      if (!Object.hasOwn(routing.duties, duty)) continue;
      if (duty === "advisory") { validateAdvisorContract(routing.duties.advisory, path, errors); continue; }
      if (!closedKeysOf(routing.duties[duty], runners, path, errors)) continue;
      for (const [runner, seed] of Object.entries(runners)) {
        if (Object.hasOwn(routing.duties[duty], runner)) validateRouteCell(routing.duties[duty][runner], seed, `${path}.${runner}`, errors);
      }
    }
  }
}

/**
 * Validates a complete pipeline.user.v3 intent. A project owns the VALUES of its routing (draft ADR "a project's pipeline.user.yaml
 * owns its routing"): the closed sets of profiles, phases, duties, runners and cell keys, the enumerations and the advisory
 * contract are checked, any model id or alias and any listed effort is valid. `critic_export` stays exact.
 */
export function validatePipelineUserV3(value, { source = "pipeline.user.v3", registry = FROZEN_REGISTRY } = {}) {
  const errors = [];
  const registryResult = validateRunnerProfilesV3Registry(registry, { source: "frozen V3 registry" });
  if (!registryResult.ok) {
    add(errors, "$", "registry_invalid", "the supplied registry is not the frozen V3 contract", "restore the committed V3 registry before validating configuration");
    return result(errors, source);
  }
  validateRoot(value, errors);
  const advisoryExport = isObject(value)
    ? validateAdvisorExport(value, errors)
    : { consent: "invalid", enabled: false };
  if (isObject(value)) {
    const routingIsClosed = validateClosedObject(value.routing, "$.routing", ["profiles", "duties"], errors, "restore exactly the registered routing object");
    if (routingIsClosed) {
      validateRoutingShape(value.routing, registry, errors);
    }
  }
  return result(errors, source, { advisoryExport });
}

/**
 * The project's validated routing for a root, read from its `pipeline.user.yaml`; the registry (the seed) with a warning when the
 * file is absent, unreadable or invalid. Pure apart from the read; one parser (yaml-lite), no second copy of the contract.
 */
export function readProjectRouting(root = process.cwd(), { readText = (path) => readFileSync(path, "utf8") } = {}) {
  const fallback = (why) => ({ source: "registry", routing: registeredRouting(), warnings: [`${PROJECT_USER_FILE} ${why}; the plugin registry routes this run`] });
  let intent;
  try { intent = parseYaml(readText(join(String(root), PROJECT_USER_FILE))); }
  catch (error) { return fallback(error?.code === "ENOENT" ? "was not found" : `could not be read (${error?.name === "YamlLiteError" ? error.message : "unreadable"})`); }
  const checked = validatePipelineUserV3(intent, { source: PROJECT_USER_FILE });
  if (!checked.ok) return fallback(`is not a valid pipeline.user.v3 (${checked.errors[0]?.path ?? "$"}: ${checked.errors[0]?.code ?? "invalid"})`);
  return { source: "project", routing: { profiles: clone(intent.routing.profiles), duties: clone(intent.routing.duties) }, warnings: [] };
}

const WARNED = new Set();
/**
 * The registry-shaped object route readers hand to `registeredFunctionalTaskRoutes`: the registry with the project's own routing in
 * place of the seed's. A fallback is announced once per process on stderr (or through `warn`), never silently.
 */
export function loadProjectRoutingRegistry(root = process.cwd(), { readText, warn } = {}) {
  const read = readProjectRouting(root, readText ? { readText } : {});
  for (const text of read.warnings) {
    if (warn) warn(text);
    else if (!WARNED.has(`${root}\0${text}`)) { WARNED.add(`${root}\0${text}`); process.stderr.write(`WARNING (project-routing): ${text}\n`); }
  }
  return { ...loadRunnerProfilesV3Registry(), profiles: read.routing.profiles, duties: read.routing.duties };
}

export function validatePipelineUserV3Json(text, options = {}) {
  try {
    return validatePipelineUserV3(JSON.parse(text), options);
  } catch {
    return result([{ path: "$", code: "parse", message: "configuration is not valid JSON", repair: "provide one valid JSON document" }], options.source ?? "pipeline.user.v3");
  }
}
