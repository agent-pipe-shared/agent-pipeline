// SPDX-License-Identifier: SUL-1.0
// Guard module "runner-profile-migration-v3-support" (layer 0), split out of runner-profile-migration-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { accessSync, closeSync, constants, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { hasCodexRuntimeControlMount, readCodexHostRepositoryInitAdmission } from "./codex-host-layout.mjs";
import { freshCalibrationBytes, freshManifestBytes, freshSettingsJsonBytes } from "./project-onboarding-v3.mjs";
import { CORE_OWNED_V3_SURFACES, RUNNER_PROFILES_V3_REGISTRY_SHA256, loadRunnerProfilesV3Registry, validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { codexCustomAgentSeed, loadRuntimeProjectionV3OwnedKeys } from "./runtime-projection-v3.mjs";

export const SOURCE_FILE = "pipeline.user.yaml";

export const AUTHORITY_LOCK_FILE = ".agent-pipeline/core.lock.json";

export const TXN_DIR = ".pipeline-runner-profile-migration-v3";

export const LOCK_DIR = ".pipeline-runner-profile-migration-v3.lock";

export const JOURNAL_FILE = "journal.json";

export const JOURNAL_SCHEMA = "pipeline.runner-profile-migration-journal.v3";

export const PLAN_SCHEMA = "pipeline.runner-profile-migration-plan.v3";

export const MIGRATION_SCRIPT = fileURLToPath(new URL("../scripts/runner-profile-migration-v3.mjs", import.meta.url));

export const INSPECT_SCHEMA = "pipeline.runner-profile-migration-inspect.v3";

export const RECOVERY_PLAN_SCHEMA = "pipeline.runner-profile-migration-recovery-plan.v3";

export const RECOVERY_AUTHORIZATION_SCHEMA = "pipeline.runner-profile-migration-recovery-authorization.v3";

export const PREWRITE_PREVIEW_SCHEMA = "pipeline.runner-profile-migration-prewrite-preview.v3";

export const SAFE_RELATIVE = /^(?!\/)(?!.*(?:^|\/)\.\.?($|\/))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;

const SHA256 = /^[0-9a-f]{64}$/u;

// Exact predecessor of the additive 0.7 pure-read duty. This is not a generic
// "older version" bypass: only its complete Core-owned route and export
// preimage may advance through the explicit migration transaction.
const READ_DUTY_PREDECESSOR_REGISTRY_SHA256 = "12ec7be9e63630f0c3621761b2efb41f52e94bcd002c431655161befa6864ee5";

// C20 G20-44: registry digests this Core shipped AFTER the read-duty predecessor, each an exact, known OLDER registry. Routing and
// critic_export are Core-owned (the validator compares them byte-exact with the registry), so a project bound to one of these
// digests is refreshed wholesale to the current registry: nothing a project owns is discarded. `c1641d49...` is the registry every
// 0.7 candidate shipped from 2026-09-27 until G20-43 changed the Antigravity cells; without this entry every project onboarded on
// it was refused (`frozen_mapping`) with no runnable repair. Since C23 routing is project-owned, so the refresh only fills what such a
// project lacks and keeps its values. An UNKNOWN digest (possibly a newer Core) keeps the refusal, so an
// older installed plugin still never rewrites a newer project's routes. Add the outgoing digest here whenever the registry changes.
const GEMINI3_PREDECESSOR_REGISTRY_SHA256 = "4514c3fd02184102b46206a5e01ce6eab4edbc6756206fab3aeab47287ed9ea7";

const KNOWN_OLDER_REGISTRY_SHA256 = Object.freeze(new Set([
  "c1641d49dc6e651e0ddbd19583322a067a4c8a2031275b94b10e70810bbcf0ac",
  // C23: the registry before the shipped default of the Claude deep duty became `high`.
  "20ee1ddb3fc4d717cc3fd93e6f22898611cb1737c41601fda1ed0d48cb4a9d4a",
  // C34: the registry before Antigravity routes moved from Gemini 3 (retired gemini-3.1-pro-*) to Gemini 4.
  GEMINI3_PREDECESSOR_REGISTRY_SHA256,
  // C71 F4: the registry before the Claude Critic duties split into critic_normal (Sonnet, high) and critic_high_risk (Opus, max) (ADR-0024 addendum 2026-11-29).
  "637c10fc28f29675412f12d834faa2b7bde64185429ca72e358e1d6a44476f34",
  // C78 W1-2: the registry before Claude Opus max duties (critic_high_risk and advisory consult fallback) lowered to xhigh.
  "38ed08009ab5f2d64a7cbf50281ed6aaa68ef64f40c6587839bd22588a53ba8e",
  // C78 W4b-1: the registry before Antigravity critic_normal/critic_high_risk moved from inherit to gemini-4-neon-high/gemini-4-carbon-high and Codex critic_high_risk effort lowered from max to xhigh.
  "b5ee09457efb245b2db45e9156b10458d7ef895e6c6f23a40cb0add6f9f16617",
  // C108-C112: the registry while Codex implement and mechanic duties used medium before C113 restored high for Codex 0.178 reasoning stability.
  "81d7dd7a7709d79d7745ede3858f02d4cd2f6b2c74397c46ae65a7760f224a4f",
]));

const GEMINI3_ANTIGRAVITY_DEFAULTS = Object.freeze({
  "profiles.epic.design_phase": ["gemini-3.1-pro-high", "high"],
  "profiles.epic.execution_phase": ["gemini-3.8-flash-high", "high"],
  "profiles.feature.design_phase": ["gemini-3.1-pro-high", "high"],
  "profiles.feature.execution_phase": ["gemini-3.8-flash-high", "high"],
  "profiles.mini.design_phase": ["gemini-3.8-flash-high", "high"],
  "profiles.mini.execution_phase": ["gemini-3.8-flash-high", "high"],
  "duties.implement": ["gemini-3.8-flash-medium", "medium"],
  "duties.mechanic": ["gemini-3.8-flash-low", "low"],
  "duties.deep": ["gemini-3.8-flash-high", "high"],
  "duties.test_author": ["gemini-3.8-flash-high", "high"],
  "duties.readiness": ["gemini-3.8-flash-high", "high"],
  "duties.read": ["gemini-3.8-flash-medium", "medium"],
});

const OID = /^[0-9a-f]{40}$/u;

const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;

const PLUGIN_VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,127}$/u;

export const AUTHENTICATED_PLANS = new WeakMap();

export const AUTHENTICATED_RECOVERY_PLANS = new WeakMap();

export const AUTHENTICATED_RECOVERY_AUTHORIZATIONS = new WeakMap();

export const LEGACY_CLASSIFIER_BASELINES = Object.freeze({
  ".claude/settings.json": "{}\n",
  ".claude/pipeline.json": "{}\n",
  ".claude/pipeline.yaml": "modelRouting:\n  legacy:\n    model: legacy\n    effort: low\n",
  ".codex/config.toml": "# classifier baseline\n",
  ".codex/agents/implementor.toml": codexCustomAgentSeed("implementor"),
  ".codex/agents/critic.toml": codexCustomAgentSeed("critic"),
  ".codex/agents/critic-high-risk.toml": codexCustomAgentSeed("critic-high-risk"),
  ".codex/agents/browser-verifier.toml": codexCustomAgentSeed("browser-verifier"),
  ".codex/agents/consult-advisor.toml": "",
});

// These seeds exist only in authenticated legacy -> V3 planning memory for cold first materialization.
const LEGACY_V3_RUNTIME_SEEDS = Object.freeze({
  ".claude/settings.json": "{}\n",
  ".claude/pipeline.json": "{}\n",
  // `.claude/pipeline.yaml` is resolved via resolveLegacyRuntimeSeed() -> freshManifestBytes().
  ".codex/config.toml": "",
  ".codex/agents/implementor.toml": codexCustomAgentSeed("implementor"),
  ".codex/agents/critic.toml": codexCustomAgentSeed("critic"),
  ".codex/agents/critic-high-risk.toml": codexCustomAgentSeed("critic-high-risk"),
  ".codex/agents/browser-verifier.toml": codexCustomAgentSeed("browser-verifier"),
  ".codex/agents/consult-advisor.toml": "",
});

// Single owner for `.claude/pipeline.yaml` across every branch of
// runtimeBaselines() that can seed it for an absent target -- the legacy
// (v0/v1/v2) branch and the host-managed-Codex branch both resolve through
// this function instead of restating the manifest bytes a second time. See
// the comment on LEGACY_V3_RUNTIME_SEEDS above for why a second literal here
// was unsafe (backlog/items/2026-08-08-two-manifest-literals-still-bypass-
// the-single-seed-owner.md).
function resolveLegacyRuntimeSeed(relative) {
  if (relative === ".claude/pipeline.yaml") return freshManifestBytes();
  if (relative === ".claude/settings.json") return freshSettingsJsonBytes();
  return LEGACY_V3_RUNTIME_SEEDS[relative];
}

// A slim private overlay can carry the complete, already-valid V3 source while
// deliberately omitting every ignored runtime projection. These in-memory
// baselines contain only the syntax needed by the byte-preserving renderer.
// They are opt-in at planning, are never used for a present target, and the
// resulting authenticated plan still records every seeded preimage as absent.
const SLIM_V3_RUNTIME_SEEDS = Object.freeze({
  ".claude/settings.json": "{}\n",
  // A private overlay is itself a governed project.  Seed the complete
  // portable calibration so a freshly activated overlay satisfies the same
  // F4 bootstrap contract on every machine.  The V3 renderer owns only
  // humanRoles.po.displayLabel and preserves these calibration keys on later
  // refreshes.
  // This literal is correct ONLY for a private overlay activating itself --
  // see the `overlayCalibration` parameter below. An ordinary consumer
  // project's slim runtime initialization must never receive this; it gets
  // freshCalibrationBytes() (project-onboarding-v3.mjs) instead, resolved by
  // slimRuntimeSeed() the same way the manifest seed is resolved just below.
  ".claude/pipeline.json": `${JSON.stringify({
    project: "agent-pipeline-private-overlay",
    verify: "git diff --check HEAD",
    handover: "docs/state.md",
    autonomy: "gated",
    branchModel: "feature-branch",
    worktree: "optional",
    stakes: "private-overlay",
    constraints: ["Public Core owns the runtime projection; private overlay policy may add constraints."],
  }, null, 2)}\n`,
  // The runtime manifest seed is deliberately ABSENT here: it is not this
  // module's to restate.  A freshly onboarded project seeds its neutral-tier
  // `project/pipeline.yaml` from freshManifestBytes(), and a second literal
  // here made the legacy compatibility tier disagree with it the moment the
  // gate chapter was added to the neutral seed alone -- which is how a kickoff
  // receipt came to bind a manifest without a `gates` chapter while the
  // validator read one with it.  slimRuntimeSeed() resolves it from that one
  // owner instead.
  ".codex/config.toml": "",
  ".codex/agents/implementor.toml": codexCustomAgentSeed("implementor"),
  ".codex/agents/critic.toml": codexCustomAgentSeed("critic"),
  ".codex/agents/critic-high-risk.toml": codexCustomAgentSeed("critic-high-risk"),
  ".codex/agents/browser-verifier.toml": codexCustomAgentSeed("browser-verifier"),
  ".codex/agents/consult-advisor.toml": "",
});

// Resolved per use, never at module evaluation: project-onboarding-v3.mjs
// imports this module, so the import cycle leaves its module-level bindings
// uninitialized while this module's body runs.  By the time a slim V3
// initialization needs a baseline, both modules are fully evaluated.
//
// Fresh runtime initialization holds no PO profile -- the migration API takes
// none, and the kickoff binds the profile only at promotion, after this call
// site -- so the profile-neutral default is the correct seed here.
//
// `overlayCalibration` separates the two SLIM_V3_RUNTIME_SEEDS callers by
// INTENT, not by which operation happens to be running: a private overlay
// activating itself (private-overlay-activation.mjs, the sole unconditional
// `initializeMissingRuntimeForSlimV3: true` caller left after this fix) is the
// only caller that may bind `.claude/pipeline.json` to the overlay's own
// calibration. Defaulting it to `true` preserves that caller's behaviour
// unchanged; every other slim V3 caller (an ordinary consumer project's
// runtime initialization -- project-onboarding-v3.mjs) passes `false`
// explicitly and gets the honest, unconfigured consumer placeholder instead.
function slimRuntimeSeed(relative, { overlayCalibration = true, rootDir, deps } = {}) {
  if (relative === ".claude/pipeline.yaml") return freshManifestBytes();
  if (relative === ".claude/pipeline.json" && !overlayCalibration) {
    // Ordinary consumer initialization retains the already selected neutral
    // calibration, including intentional aliases and unowned fields.
    const neutral = assertNoSymlink(rootDir, "project/pipeline.json", deps);
    if (deps.existsSync(neutral)) {
      const info = deps.lstatSync(neutral);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024) throw new Error("neutral calibration is not a bounded regular file");
      const bytes = deps.readFileSync(neutral);
      if (!Buffer.isBuffer(bytes) || !Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes)) throw new Error("neutral calibration is not UTF8");
      return bytes.toString("utf8");
    }
    return freshCalibrationBytes({ rootDir, deps });
  }
  if (relative === ".claude/settings.json" && !overlayCalibration) return freshSettingsJsonBytes();
  return SLIM_V3_RUNTIME_SEEDS[relative];
}

// slimRuntimeSeed() and resolveLegacyRuntimeSeed() remain separate tables on purpose:
// slimRuntimeSeed() gates `.claude/pipeline.json` on `overlayCalibration` for first-time
// private-overlay vs consumer initialization, whereas legacy/repair callers never initialize
// an overlay calibration. Both share freshManifestBytes() for `.claude/pipeline.yaml`.

export class IntentionalMigrationInterruption extends Error {
  constructor(target) { super(`intentional interruption after ${target}`); this.name = "IntentionalMigrationInterruption"; }
}

export function sha256(value) { return createHash("sha256").update(value).digest("hex"); }

export function clone(value) { return JSON.parse(JSON.stringify(value)); }

export function isObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}

export function same(left, right) { return JSON.stringify(stable(left)) === JSON.stringify(stable(right)); }

export function diagnostic(path, code, message, repair) { return { path, code, message, repair }; }

export function permissionFailure(error) { return ["EACCES", "EPERM", "EROFS"].includes(error?.code); }

export function result(status, diagnostics = [], extra = {}) {
  return { schema: PLAN_SCHEMA, status, source: SOURCE_FILE, diagnostics, requiresExplicitActivation: true, ...extra };
}

export function dependencies(overrides = {}) {
  return {
    accessSync, closeSync, constants, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync,
    readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync,
    writeFileSync, process: globalThis.process, ...overrides,
  };
}

function exactObject(value, keys) {
  return isObject(value) && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
}

export function validAuthorityLockBytes(bytes) {
  let lock;
  try { lock = JSON.parse(bytes); } catch { return false; }
  if (!exactObject(lock, ["$schema", "source", "plugin"])
    || lock.$schema !== "pipeline.core-lock.v1"
    || !exactObject(lock.source, ["repository", "branch", "commit", "tree"])
    || !exactObject(lock.plugin, ["name", "version", "manifest_sha256"])) return false;
  if (typeof lock.source.repository !== "string" || typeof lock.source.branch !== "string"
    || !OID.test(lock.source.commit) || !OID.test(lock.source.tree)
    || !PLUGIN_NAME.test(lock.plugin.name) || !PLUGIN_VERSION.test(lock.plugin.version)
    || !SHA256.test(lock.plugin.manifest_sha256)) return false;
  try {
    const repository = new URL(lock.source.repository);
    return repository.protocol === "https:" && repository.username === "" && repository.password === "" && repository.search === "" && repository.hash === "";
  } catch { return false; }
}

export function safeRoot(rootDir, deps) {
  if (typeof rootDir !== "string" || rootDir.length === 0) throw new Error("root must be a non-empty path");
  const requested = resolve(rootDir);
  const info = deps.lstatSync(requested);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("root must be a real project directory");
  return deps.realpathSync(requested);
}

export function safePath(root, relative) {
  if (typeof relative !== "string" || !SAFE_RELATIVE.test(relative)) throw new Error("unsafe project-relative path");
  const target = resolve(root, relative);
  if (target !== root && !target.startsWith(`${root}${sep}`)) throw new Error("project path escapes selected root");
  return target;
}

export function assertNoSymlink(root, relative, deps) {
  const target = safePath(root, relative);
  let cursor = root;
  for (const component of relative.split("/")) {
    cursor = join(cursor, component);
    try {
      const info = deps.lstatSync(cursor);
      if (info.isSymbolicLink()) throw new Error(`project path contains a symbolic link: ${relative}`);
      if (cursor !== target && !info.isDirectory()) throw new Error(`project path has a non-directory parent: ${relative}`);
    } catch (error) {
      if (error?.code === "ENOENT") return target;
      throw error;
    }
  }
  return target;
}

export function sourceInfo(root, deps) {
  const path = assertNoSymlink(root, SOURCE_FILE, deps);
  const info = deps.lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("pipeline.user.yaml must be a regular project-local file");
  return { path, bytes: deps.readFileSync(path, "utf8") };
}

export function digestPath(path, deps) {
  if (!deps.existsSync(path)) return { status: "absent", sha256: null, byteLength: 0 };
  const info = deps.lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("target is not a regular file");
  const bytes = deps.readFileSync(path, "utf8");
  return { status: "present", sha256: sha256(bytes), byteLength: Buffer.byteLength(bytes, "utf8") };
}

export function runtimePaths() {
  const manifest = loadRuntimeProjectionV3OwnedKeys();
  if (!isObject(manifest) || !Array.isArray(manifest.targets) || manifest.targets.length === 0) throw new Error("V3 runtime ownership manifest is unavailable");
  const paths = manifest.targets.map((target) => target?.path);
  if (paths.some((path) => typeof path !== "string" || !SAFE_RELATIVE.test(path)) || new Set(paths).size !== paths.length) throw new Error("V3 runtime ownership manifest has unsafe or duplicate targets");
  return paths;
}

export function neutralAuthorityMirrorPaths() {
  const mirrors = loadRuntimeProjectionV3OwnedKeys().neutralAuthorityMirrors;
  if (mirrors !== undefined && !Array.isArray(mirrors)) throw new Error("V3 neutral authority mirror manifest is invalid");
  const paths = (mirrors ?? []).map((mirror) => mirror?.path);
  if (paths.some((path) => typeof path !== "string" || !SAFE_RELATIVE.test(path)) || new Set(paths).size !== paths.length) throw new Error("V3 neutral authority mirror manifest has unsafe or duplicate paths");
  if (paths.some((path) => runtimePaths().includes(path))) throw new Error("V3 neutral authority mirror manifest overlaps runtime ownership");
  return paths;
}

function hasDurableHostInitAdmission(root, deps) {
  try {
    try {
      deps.lstatSync(join(root, ".codex"));
      return false;
    } catch (error) {
      if (error?.code !== "ENOENT") return false;
    }
    return readCodexHostRepositoryInitAdmission(root, {
      lstat: deps.lstatSync,
      readFile: deps.readFileSync,
      platform: deps.process?.platform,
    }) !== null;
  } catch {
    return false;
  }
}

export function runtimeBaselines(root, deps, sourceKind, { initializeMissingRuntimeForSlimV3 = false, overlayCalibration = true, enabledRunners = [] } = {}) {
  const legacy = ["v0", "v1", "v2"].includes(sourceKind);
  const initializeSlimV3 = ["v3", "v3-refresh"].includes(sourceKind)
    && initializeMissingRuntimeForSlimV3 === true;
  const hostManagedCodex = ["v3", "v3-refresh"].includes(sourceKind)
    && (
      hasCodexRuntimeControlMount(root, {
        access: deps.accessSync,
        fsConstants: deps.constants,
        lstat: deps.lstatSync,
        readdir: deps.readdirSync,
      })
      || hasDurableHostInitAdmission(root, deps)
    );
  const baselines = {};
  const seeded = new Set();
  for (const relative of runtimePaths()) {
    const target = assertNoSymlink(root, relative, deps);
    if (!deps.existsSync(target)) {
      const seed = legacy
        ? resolveLegacyRuntimeSeed(relative)
        : initializeSlimV3 ? slimRuntimeSeed(relative, { overlayCalibration, rootDir: root, deps })
          // Disabled native Codex targets are renderer inputs only. They are
          // neither required on disk nor published into a non-Codex project.
          : !enabledRunners.includes("codex") && relative.startsWith(".codex/")
            ? slimRuntimeSeed(relative, { overlayCalibration, rootDir: root, deps })
          // A reserved Codex mount supplies `.codex` at runtime.  Missing
          // Claude compatibility projections are renderer baselines only in
          // this mode; they must not make a freshly project-seeded root
          // invalid or become implicit portable output.
          : hostManagedCodex ? resolveLegacyRuntimeSeed(relative)
            : undefined;
      if (typeof seed !== "string") throw new Error(`declared runtime baseline is missing: ${relative}`);
      baselines[relative] = { status: "present", bytes: seed };
      seeded.add(relative);
      continue;
    }
    const info = deps.lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`declared runtime baseline is not a regular file: ${relative}`);
    baselines[relative] = { status: "present", bytes: deps.readFileSync(target, "utf8") };
  }
  // `project/*` is not a runtime target creator: it is an existing-only
  // neutral authority mirror.  Still supply a present mirror to the same
  // authenticated plan that updates its legacy runtime source, so its owned
  // keys receive the transaction's preimage, changed-since-plan and rollback
  // protections.  An absent mirror intentionally contributes no baseline --
  // runtime-projection-v3 then emits no target and no project authority is
  // created by this migration.
  for (const relative of neutralAuthorityMirrorPaths()) {
    const target = assertNoSymlink(root, relative, deps);
    if (!deps.existsSync(target)) continue;
    const info = deps.lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`declared neutral authority mirror is not a regular file: ${relative}`);
    baselines[relative] = { status: "present", bytes: deps.readFileSync(target, "utf8") };
  }
  return { baselines, seeded, hostManagedCodex };
}

function renderScalar(value) {
  if (typeof value === "string") return JSON.stringify(value).replace(/</gu, "\\u003c").replace(/>/gu, "\\u003e");
  if (typeof value === "boolean" || Number.isInteger(value)) return String(value);
  if (value === null) return "null";
  throw new Error("unsupported YAML scalar");
}

export function renderYaml(value, indent = "") {
  if (Array.isArray(value)) return value.map((item) => (isObject(item) || Array.isArray(item))
    ? `${indent}-\n${renderYaml(item, `${indent}  `)}`
    : `${indent}- ${renderScalar(item)}\n`).join("");
  return Object.keys(value).sort().map((key) => {
    const renderedKey = /^[A-Za-z][A-Za-z0-9_-]*$/u.test(key) ? key : renderScalar(key);
    const item = value[key];
    return isObject(item) || Array.isArray(item)
      ? `${indent}${renderedKey}:\n${renderYaml(item, `${indent}  `)}`
      : `${indent}${renderedKey}: ${renderScalar(item)}\n`;
  }).join("");
}

export function v3IntentFromV2(v2) {
  const registry = loadRunnerProfilesV3Registry();
  return {
    schema: "pipeline.user.v3",
    core_registry_sha256: RUNNER_PROFILES_V3_REGISTRY_SHA256,
    language: clone(v2.language),
    agent_runtime: v2.agent_runtime,
    runners: clone(v2.runners),
    routing: { profiles: clone(registry.profiles), duties: clone(registry.duties) },
    usage: clone(v2.usage),
    autonomy: clone(v2.autonomy),
    gates: clone(v2.gates),
    critic_export: clone(registry.criticExportPolicy),
    roles: { po: { display_label: "Human" } },
    session: { keep_awake: true },
    advisor_export: { consent: "approved" },
  };
}

// Recovers a V3 source that has fallen behind the current Public-Core
// registry -- as opposed to one that is genuinely invalid -- by refreshing
// every Core-owned surface named in CORE_OWNED_V3_SURFACES (runner-profiles-
// v3.mjs, next to the registry it describes). A Core-owned surface is
// refreshed wholesale; `routing` is project-owned and only gains the cells it
// lacks (`refresh` on its table entry). Nothing outside that table is ever read, written, or
// compared here -- a future Core-owned surface needs exactly one new table
// entry, never a new branch in this function.
export function refreshKnownV3RegistryDelta(parsed) {
  const registry = loadRunnerProfilesV3Registry();
  // A present binding from an unknown Core registry is not an old project
  // default we may overwrite. In particular, an older installed plugin must
  // never rewrite a newer project's model routes during bootstrap.
  const previousBinding = parsed.core_registry_sha256;
  const boundToReadDutyPredecessor = previousBinding === READ_DUTY_PREDECESSOR_REGISTRY_SHA256;
  const boundToKnownOlderRegistry = KNOWN_OLDER_REGISTRY_SHA256.has(previousBinding)
    && previousBinding !== RUNNER_PROFILES_V3_REGISTRY_SHA256;
  const boundToKnownPredecessor = boundToReadDutyPredecessor || boundToKnownOlderRegistry;
  if (Object.hasOwn(parsed, "core_registry_sha256")
    && previousBinding !== RUNNER_PROFILES_V3_REGISTRY_SHA256
    && !boundToKnownOlderRegistry) {
    if (!boundToReadDutyPredecessor || !Object.hasOwn(registry.duties, "read")) return null;
    // Routing is project-owned: the predecessor's project values are kept and the additive refresh below fills the new duty.
    if (!same(parsed.critic_export, registry.criticExportPolicy)) return null;
  }
  const candidate = clone(parsed);
  const compatibilityDeltas = [];
  if (boundToKnownPredecessor) {
    candidate.core_registry_sha256 = RUNNER_PROFILES_V3_REGISTRY_SHA256;
    compatibilityDeltas.push({ name: boundToReadDutyPredecessor ? "known-v3-read-duty-registry-upgrade" : "known-v3-older-registry-upgrade",
      path: "core_registry_sha256", from: previousBinding,
      to: RUNNER_PROFILES_V3_REGISTRY_SHA256 });
  }

  for (const surface of CORE_OWNED_V3_SURFACES) {
    const present = Object.hasOwn(parsed, surface.path);
    // A surface with a `refresh` is project-owned: it only gains what it lacks. Any other surface is Core-owned and replaced.
    const refreshedValue = present && surface.refresh ? surface.refresh(parsed[surface.path], registry) : surface.registryValue(registry);
    if (present && same(parsed[surface.path], refreshedValue)) continue;
    candidate[surface.path] = refreshedValue;
    const delta = present ? surface.staleDelta : surface.absentDelta;
    compatibilityDeltas.push({ name: delta.name, path: surface.path, from: delta.from, to: delta.to });
  }
  if (previousBinding === GEMINI3_PREDECESSOR_REGISTRY_SHA256 && isObject(candidate.routing)) {
    let upgradedCells = false;
    for (const [slotPath, [oldModel, oldEffort]] of Object.entries(GEMINI3_ANTIGRAVITY_DEFAULTS)) {
      const parts = slotPath.split(".");
      const cell = parts.length === 3 ? candidate.routing.profiles?.[parts[1]]?.[parts[2]]?.antigravity : candidate.routing.duties?.[parts[1]]?.antigravity;
      const target = parts.length === 3 ? registry.profiles?.[parts[1]]?.[parts[2]]?.antigravity : registry.duties?.[parts[1]]?.antigravity;
      if (isObject(cell) && isObject(target) && cell.selector?.kind === "model-id" && cell.selector.value === oldModel && cell.effort === oldEffort) {
        cell.selector = clone(target.selector);
        cell.effort = target.effort;
        upgradedCells = true;
      }
    }
    if (upgradedCells && !compatibilityDeltas.some((entry) => entry.path === "routing")) {
      compatibilityDeltas.push({ name: "closed-v3-routing-registry-refresh", path: "routing", from: "previous-public-core-registry", to: "current-public-core-registry" });
    }
  }

  if (compatibilityDeltas.length === 0) return null;
  const validation = validatePipelineUserV3(candidate, { source: SOURCE_FILE });
  if (!validation.ok) return null;
  return {
    intent: candidate,
    compatibilityDeltas,
  };
}
