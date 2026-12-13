// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-c34-1" (layer 0), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { loadRunnerProfilesV3Registry, validatePipelineUserV3 } from "./runner-profiles-v3.mjs";
import { poGateProfileProjectionPaths, validatePoGateAuthorityForRepository, validatePoGateProfileForRepository } from "./po-gate-authority.mjs";
import { loadRuntimeProjectionV3OwnedKeys } from "./runtime-projection-v3.mjs";
import { LEGACY_CALIBRATION, LEGACY_STATE, NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "./project-authority.mjs";
import { derivePlanLifecycle } from "./plan-spec-state-v2.mjs";
import { CRITICAL_HUMAN_PROOF_POLICY_PATH } from "./critical-human-proof-policy.mjs";
import { readMachinePlane } from "./machine-plane.mjs";
import { ONBOARDING_SCRIPT, SOURCE, commandAction, decodeUtf8Strict, deps, describe, diagnostic, freshBaselines, readBoundPhysicalFile, runtimePaths, safePath, safeRoot, sha256, stable } from "./project-onboarding-v3-core.mjs";
import { currentRuntimeBaselines } from "./project-onboarding-v3-recovery-core.mjs";
import { appendEvidenceLinguistAttributes } from "./onboarding-scaffold-paths.mjs";

// Wave 4 onboarding coordinator, step 6 (design SSa.4/SSe; NVA-W5-COORD-STEP6-1).
// The three new v4Inspection statuses a genuinely fresh repo now settles into
// instead of "kickoff-required" -- every existing status-set gate that used
// "kickoff-required" as a proxy for "fresh repo, about to need onboarding
// conversation input" is widened to also admit these, additively, alongside
// the original.
export const INTAKE_COORDINATOR_STATUSES = ["intake-required", "intake-design-questions-required", "bootstrap-binding-required"];

// Closed placeholder token used only in the structured handover action below.
// A driver replaces this ONE argv element with the PO's verbatim verifyCommand
// answer before executing the nested applyAction. It is data, never a shell
// interpolation convention and never itself accepted by pipeline-state.mjs.
export const PROJECT_ONBOARDING_VERIFY_COMMAND_PLACEHOLDER = "<PO_VERIFY_COMMAND>";

export const PROJECT_ONBOARDING_INITIAL_ANSWERS_RECEIPT_PATH = ".git/agent-pipeline/onboarding-initial-answers.json";

export const LEGACY_SCHEMA = "pipeline.project-onboarding.v3";

export const PLAN_SCHEMA = "pipeline.project-onboarding-plan.v3";

export const REMOTE_ADOPTION_PLAN_SCHEMA = "pipeline.project-onboarding-remote-adoption-plan.v1";

export const PARTIAL_AUTHORITY_PLAN_SCHEMA = "pipeline.project-onboarding-partial-authority-plan.v1";

const PARTIAL_AUTHORITY_SOURCE = "canonical-fresh-v3";

export const AUTHENTICATED = new WeakMap();

export const USER_RESERVED_PATHS = new Set([".agents", ".claude", ".codex", "project"]);

/**
 * The paths the Pipeline itself tells a project to write into, ignored so the
 * project is not handed a repository the Pipeline immediately dirties.
 *
 * `scratch/` is where the bootstrap skill sends every agent for temporary files,
 * and nothing was ignoring it: the skill said so in its own text ("Onboarding does
 * not add `scratch/` to your `.gitignore`"), which made the gap a documented
 * defect rather than an unknown one. `evidence/` is where the shipped producers
 * write the verify and security artifacts the push gate demands -- and that one is
 * not cosmetic: `security-scan.mjs` REFUSES a dirty working tree, so the evidence
 * the gate requires is what makes the scan that produces the rest of it
 * impossible. Measured 2026-08-09: all four adapters returned
 * `working-tree-not-clean` until `evidence/` was ignored.
 *
 * `project/pipeline-state.json` is the third: `pipeline-state.mjs`'s own working-
 * tree state file, which changes on nearly every `pipeline-state.mjs` command --
 * including `approve-push` itself. Left tracked, that dirties the tree on every
 * command (blocking `verify-evidence-producer`'s clean-tree requirement the same
 * way an untracked `evidence/` did) and can invalidate an already-signed,
 * commit-bound push approval if it gets re-committed after signing
 * (`docs/state.md`, 2026-08-07/08 push-approval entries). Unlike the other two
 * this is a FILE, not a directory the Pipeline populates over time -- but the
 * file itself is never a target THIS module writes (grep confirms
 * "pipeline-state.json" appears nowhere else in this file): it is created later,
 * exclusively by `pipeline-state.mjs`'s own write path, which requires the
 * authority files this module creates (`project/pipeline.json`,
 * `project/pipeline.yaml`) to already exist and therefore can only run AFTER
 * `applyProjectOnboardingV3` has returned. `applyProjectOnboardingV3` writes
 * every target -- including this `.gitignore` seed -- synchronously within one
 * call and never touches the Git index itself (no `git add`/`git commit`
 * anywhere in it), so the seed is complete on disk before any later step could
 * ever create `project/pipeline-state.json`. There is consequently no ordering
 * window here to close with anything beyond the ignore rule itself (investigated
 * for GF-084; see the regression test extending IGNORESEED-1 for the checked-in
 * proof against a real Git repository).
 *
 * Every entry is ANCHORED (`/scratch/`, not `scratch/`). An unanchored rule
 * is how `evidence/` once swallowed `backlog/evidence/` in this repository and
 * silently broke the closure citations the backlog gate demands
 * (`pipeline.over-broad-ignore-rule-swallows-closure-evidence`). The same
 * one-character omission must not be reintroduced by the thing that fixes it.
 *
 * Written ONLY when the project has no `.gitignore` at all. Appending to a file
 * the project owns is a different decision with a different cost, and the seed
 * does not take it unasked: a project that already has one keeps it untouched and
 * is told what to add -- see `REQUIRED_PROJECT_IGNORE_PATTERNS` /
 * `withPendingProjectIgnoreGapAsk()` below, which is exactly that ask-step
 * (2026-08-28 backlog: the-push-gate-is-unsatisfiable-in-any-installed-plugin-
 * deployment.md, consumer HA -- an owned `.gitignore` missing these entries left
 * a signed push candidate with no exit once the evidence/security producers
 * dirtied the tree AFTER the signature already existed).
 */
export const PROJECT_IGNORE_SEED = [
  "# Written by Agent-Pipeline onboarding because this repository had no .gitignore.",
  "# Entries are paths the Pipeline itself writes into. Anchored on purpose: an",
  "# unanchored `evidence/` also matches `<anything>/evidence/`.",
  "",
  "# Agent scratch space (the bootstrap skill sends every agent here).",
  "/scratch/",
  "",
  "# Verify and security evidence. security-scan refuses a dirty working tree, so",
  "# leaving these tracked makes the security gate impossible to satisfy.",
  "/evidence/",
  "",
  "# pipeline-state.mjs's own state file. It changes on nearly every",
  "# pipeline-state.mjs command (including approve-push itself); leaving it",
  "# tracked dirties the tree on every command and can invalidate an already",
  "# signed, commit-bound push approval if it gets re-committed after signing.",
  "/project/pipeline-state.json",
  "",
  "# Claude Code session-scratch state under .claude/: worktree-isolated dispatch",
  "# directories and per-session usage/consent/model-identity markers this",
  "# Pipeline's own scripts write. Named individually, NOT a blanket `.claude/`",
  "# ignore -- .claude/settings.json, .claude/pipeline.json and",
  "# .claude/pipeline.yaml are tracked project configuration and must stay",
  "# tracked. Leaving these untracked-but-unignored is what left a dirty tree",
  "# blocking verify and, in turn, push approval on a fresh greenfield project",
  "# (2026-08-29 backlog: a-dirty-claude-directory-blocks-verify-which-blocks-",
  "# push-approval.md).",
  "/.claude/worktrees/",
  "/.claude/settings.local.json",
  "/.claude/.usage-*.json",
  "/.claude/.stop-suggest-*.json",
  "/.claude/.pipeline-install-consent-*.json",
  "/.claude/.main-session-model-identity-*.json",
  "/.claude/.proof-wait-stop-*.json",
  "",
  "# Common build/dependency outputs on fresh greenfield projects (unanchored,",
  "# optional -- not required for projects that already own a .gitignore).",
  "node_modules/",
  "dist/",
  "",
].join("\n");

// Derived, never a second hand-copied list: these are the exact anchored
// lines `PROJECT_IGNORE_SEED` writes for a from-scratch project. Reusing the
// single source of truth means the from-scratch seed and the owned-.gitignore
// gap check (below) can never silently drift apart the way a duplicated
// literal array would.
export const REQUIRED_PROJECT_IGNORE_PATTERNS = PROJECT_IGNORE_SEED.split("\n").filter((line) => line.startsWith("/"));

// C68 D6 (VEP-DRIFT): the one required line the Verify/security outputs depend on, as a typed finding instead of a line inside a longer ask. The
// line is read from the seed (REQUIRED_PROJECT_IGNORE_PATTERNS), never restated; the same exact-trimmed-line reading as the gap ask
// (`missingProjectIgnorePatterns`, project-onboarding-v3-c34-5.mjs). Pure: it reads text, it never writes the project's own file. `null` when the line is present.
const EVIDENCE_IGNORE_LINE = REQUIRED_PROJECT_IGNORE_PATTERNS.find((line) => line === "/evidence/");
export function projectEvidenceIgnoreFinding(gitignoreText) {
  const present = new Set(String(gitignoreText ?? "").split(/\r?\n/u).map((line) => line.trim()));
  if (present.has(EVIDENCE_IGNORE_LINE)) return null;
  return Object.freeze({
    code: "PROJECT-IGNORE-EVIDENCE-MISSING",
    line: EVIDENCE_IGNORE_LINE,
    notice: `This project's own .gitignore has no ${EVIDENCE_IGNORE_LINE} line, so the Verify and security evidence files the Pipeline writes into evidence/ show up as untracked paths. Add this exact line to the .gitignore yourself (the Pipeline never writes a file the project owns): ${EVIDENCE_IGNORE_LINE}`,
  });
}

// D47: digest-bound evidence bytes must survive a checkout with core.autocrlf=true.
// Same single-source rule as the ignore patterns: the required lines are derived from
// the seed. Seeded only for a project that owns no .gitattributes; an owned file is
// never rewritten, only asked about (mutation:false).
export const PROJECT_ATTRIBUTES_SEED = appendEvidenceLinguistAttributes([
  "specs/**/evidence/** text eol=lf",
  "evidence/** text eol=lf",
  "",
].join("\n"));

// C92-A2 (greenfield run P2 #13): create-only seed for telemetry/costs.md so greenfield feature close never hits telemetryEmpty.
export const PROJECT_TELEMETRY_COSTS_SEED = [
  "# Cost telemetry",
  "",
  "| Date | Session/Block | Role | Model/Effort | Task (short) | Tokens per `/usage` | First-Pass (y/n) | Interventions needed (y/n) | Notes |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  "",
].join("\n");

export const REQUIRED_PROJECT_ATTRIBUTE_LINES = [
  "specs/**/evidence/** text eol=lf",
  "evidence/** text eol=lf",
];

export const SETTINGS_ALLOWLIST_MERGE_SCRIPT = fileURLToPath(new URL("../scripts/settings-allowlist-merge.mjs", import.meta.url));

export const ONBOARDING_INIT_DRIVER = fileURLToPath(new URL("../scripts/onboarding-init.mjs", import.meta.url));

export const HOST_REPOSITORY_INIT_SCRIPT = fileURLToPath(new URL("../scripts/codex-host-repository-init.mjs", import.meta.url));

export const SESSION_CLEANUP_SCRIPT = fileURLToPath(new URL("../scripts/session-cleanup.mjs", import.meta.url));

export const SESSION_CAPABILITY_DIAGNOSE_SCRIPT = fileURLToPath(new URL("../scripts/session-capability-diagnose.mjs", import.meta.url));

export const PO_AUTHORITY_REBIND_WRITER = fileURLToPath(new URL("../scripts/pipeline-state.mjs", import.meta.url));

const PO_PROFILE_REPAIR_WRITER = fileURLToPath(new URL("../scripts/po-gate-profile-repair.mjs", import.meta.url));

export const PROJECT_AUTHORITY_MIGRATION_WRITER = fileURLToPath(new URL("../scripts/project-authority-migration.mjs", import.meta.url));

// This module's own install location IS the real absolute path every pipeline
// script it hands the project actually lives at on THIS machine -- the same
// derivation the *_SCRIPT/*_WRITER constants above already use per-script. A
// consumer project's runner-permission allowlist (below) is scoped to the
// whole directory rather than one entry per script, because Direction in
// backlog/items/2026-08-28-a-consumer-project-must-allowlist-every-runner-
// lane-itself.md is a coverage guarantee ("every pipeline script the flow
// itself hands it"), and this directory is exactly the set of scripts
// onboarding invokes across its own lifecycle (see the *_SCRIPT/*_WRITER
// constants above, all siblings of this one directory).
export const SCRIPTS_DIR = fileURLToPath(new URL("../scripts/", import.meta.url));

export const SHA256_RE = /^[a-f0-9]{64}$/u;

export const REMOTE_REF_RE = /^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u;

function clone(value) { return JSON.parse(JSON.stringify(value)); }

// Fail-closed runner identity (ADR-0051/ADR-0057 R1; backlog:
// absent-runner-flag-silently-defaults-to-codex, decision: candidate 1). No
// helper in this module may reach a runner identity by assuming one -- an
// absent `runner` is a caller error, never a silently substituted "codex".
// Same shape and naming convention as the sibling contract already enforced
// on the apply-action constructor (commit 94b8a72,
// APPLY-ACTION-RUNNER-REQUIRED in onboarding-continuity.mjs): a typed error
// that names the exact function that could not resolve one, so the module
// speaks one convention rather than two.
//
// This is deliberately distinct from "which runner is executing this
// process" (an environment read, legitimate only at a CLI/session entry
// boundary that then threads the value forward explicitly -- see
// pipeline-start-preflight.mjs) versus "which runner is this project for"
// (what every parameter validated here answers). Deriving the latter from
// `process.env.CLAUDECODE` inside this module was tried and reverted: it
// broke every test that exercises a Codex-shaped project from a session that
// is itself running under Claude Code, because the two questions coincide
// live and diverge under test -- evidence the questions are different, not
// evidence either answer is safe to assume.
class OnboardingRunnerRequiredError extends Error {
  constructor(caller) {
    super(`${caller} cannot proceed without an explicit runner identity; none is assumed`);
    this.name = "OnboardingRunnerRequiredError";
    this.code = "ONBOARDING-RUNNER-REQUIRED";
    this.caller = caller;
  }
}

export function requireRunner(runner, caller) {
  if (typeof runner !== "string" || runner.length === 0) throw new OnboardingRunnerRequiredError(caller);
  return runner;
}

function renderScalar(value) {
  if (typeof value === "string") return JSON.stringify(value).replace(/</gu, "\\u003c").replace(/>/gu, "\\u003e");
  if (typeof value === "boolean" || Number.isInteger(value)) return String(value);
  throw new Error("unsupported V3 YAML scalar");
}

export function renderYaml(value, indent = "") {
  if (Array.isArray(value)) return value.map((item) => (item && typeof item === "object")
    ? `${indent}-\n${renderYaml(item, `${indent}  `)}` : `${indent}- ${renderScalar(item)}\n`).join("");
  return Object.keys(value).sort().map((key) => {
    const child = value[key];
    return child && typeof child === "object" ? `${indent}${key}:\n${renderYaml(child, `${indent}  `)}` : `${indent}${key}: ${renderScalar(child)}\n`;
  }).join("");
}

export function projectAuthorityPaths(root, fs) {
  if (typeof fs.resolveProjectAuthorityPaths === "function") {
    return fs.resolveProjectAuthorityPaths(root);
  }
  const resolved = resolveProjectAuthorityPaths({ rootDir: root });
  if (resolved.status === "ready") return resolved;
  const neutralState = safePath(root, NEUTRAL_STATE, fs);
  const legacyState = safePath(root, LEGACY_STATE, fs);
  const neutral = fs.existsSync(neutralState) || !fs.existsSync(legacyState);
  return {
    status: "compatibility",
    source: neutral ? "neutral" : "legacy",
    state: neutral ? NEUTRAL_STATE : LEGACY_STATE,
    calibration: neutral ? NEUTRAL_CALIBRATION : LEGACY_CALIBRATION,
  };
}

// NVA-R5-LANGWIRE: `correctSeededKickoffLanguage`/`correctPromotedLanguage`
// (the PO-answered-language correction called by
// `applyProjectOnboardingKickoffV4`/`applyProjectOnboardingKickoffPromotionV4`
// below) moved to `./onboarding-language-correction.mjs` -- see that module's
// own header comment for the full history (kickoff is the first point the
// human's real language answer is known; a second call site exists for
// promotion because kickoff-design.md's second, document-specific language
// question arrives only after kickoff) and why it moved (the coordinator-
// sourced `bootstrap-bind-apply` flow in `onboarding-continuity.mjs` needed
// the identical, already-two-axis-safe correction, and that module cannot
// import this one -- the dependency already runs the other way).

// The receipt this publishes is only valid if it binds exactly the two files
// the PO-gate authority reads back, so the pair is resolved by that authority
// and never named here. Naming the runtime manifest locally is what broke a
// fresh kickoff: the receipt bound the legacy-tier `.claude/pipeline.yaml`
// while the validator read the neutral-tier `project/pipeline.yaml`, which
// only *looked* correct while both tiers happened to be seeded byte-identical.
export function initializeKickoffPoProfile(root, fs) {
  const projection = poGateProfileProjectionPaths(root);
  const sourceBytes = readBoundPhysicalFile(safePath(root, projection.source, fs), fs);
  const runtimeBytes = readBoundPhysicalFile(safePath(root, projection.manifest, fs), fs);
  const initialized = fs.initializePoGateProfileReceipt({
    rootDir: root,
    userYamlText: sourceBytes,
    runtimeYamlText: runtimeBytes,
  });
  if (!initialized?.ok) {
    throw new Error(`kickoff PO profile initialization failed (${initialized?.code ?? "unavailable"})`);
  }
  return initialized;
}

export function rootEntries(root, fs) {
  return fs.readdirSync(root).sort().map((name) => {
    const path = join(root, name);
    const info = fs.lstatSync(path);
    let writable = false;
    try { fs.accessSync(path, fs.constants.W_OK); writable = true; } catch {}
    let empty = false;
    if (info.isDirectory() && !info.isSymbolicLink()) {
      try { empty = fs.readdirSync(path).length === 0; } catch {}
    }
    return { name, symlink: info.isSymbolicLink(), directory: info.isDirectory(), file: info.isFile(), writable, empty };
  });
}

/**
 * Read-only recovery planning for an old, incomplete Pipeline authority.
 * This deliberately inventories user surfaces but does not infer a V3 source
 * from legacy calibration and does not create any target.
 */
export function planProjectPartialAuthorityAdoption({ rootDir = process.cwd(), profile = null, source = null, runner, deps: overrides = {} } = {}) {
  requireRunner(runner, "planProjectPartialAuthorityAdoption");
  const fs = deps(overrides);
  let root;
  try { root = safeRoot(rootDir, fs); } catch (error) {
    return { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "unsafe-root", diagnostics: [diagnostic("$.root", "unsafe_root", error.message, "supply a physical project root")] };
  }
  const legacy = safePath(root, LEGACY_CALIBRATION, fs);
  const v3 = safePath(root, SOURCE, fs);
  if (!fs.existsSync(legacy) || fs.existsSync(v3)) {
    return { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "not-applicable", root, diagnostics: [diagnostic("$.authority", "partial_authority_not_applicable", "the legacy-without-V3 recovery shape is absent", "use the lifecycle action returned for the current authority shape")] };
  }
  const supportedProfiles = ["epic", "feature", "mini"];
  if (!supportedProfiles.includes(profile) || source !== PARTIAL_AUTHORITY_SOURCE) {
    return {
      schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "selection-required", root,
      selection: { profiles: supportedProfiles, sources: [PARTIAL_AUTHORITY_SOURCE] },
      diagnostics: [diagnostic("$.selection", "partial_authority_selection_required", "no explicit reconstructable V3 authority selection is bound", "re-run plan-partial-authority with --profile and --source canonical-fresh-v3 after PO selection")],
    };
  }
  const paths = [".claude", ".agents", ".codex", "docs"].filter((relative) => fs.existsSync(safePath(root, relative, fs))).sort();
  try {
    const artifacts = paths.map((relative) => ({ path: relative, snapshot: physicalTreeSnapshot(safePath(root, relative, fs), fs) }));
    const intent = freshIntent(runner, fs);
    if (!validatePipelineUserV3(intent).ok) throw new Error("canonical V3 source is invalid");
    // This path holds an explicit PO profile selection, so the seeded gate
    // chapter is the one that profile asks for.
    const baselines = freshBaselines(intent, { rootDir: root, profile, fs });
    // Same three portable targets the primary onboarding flow writes for the
    // seeded blocking `push` gate, PLUS the matching proof policy
    // (CRITICAL_HUMAN_PROOF_POLICY_PATH) -- this route seeds the identical
    // gate chapter (see freshGateChapter below) and would otherwise leave a
    // reconstructed project's first `approve-push` refusing with
    // CRITICAL-PROOF-POLICY-KIND-REQUIRED, exactly the defect
    // freshCriticalHumanProofPolicyBytes exists to remove.
    const targets = [
      { path: SOURCE, bytes: renderYaml(intent) },
      { path: ".claude/pipeline.yaml", bytes: baselines[".claude/pipeline.yaml"].bytes },
      { path: NEUTRAL_MANIFEST, bytes: baselines[NEUTRAL_MANIFEST].bytes },
      { path: CRITICAL_HUMAN_PROOF_POLICY_PATH, bytes: baselines[CRITICAL_HUMAN_PROOF_POLICY_PATH].bytes },
    ].sort((left, right) => left.path.localeCompare(right.path));
    for (const target of targets) if (fs.existsSync(safePath(root, target.path, fs))) throw new Error(`Pipeline-owned target already exists: ${target.path}`);
    const plan = { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "ready", root, selection: { profile, source }, artifacts, targets: targets.map((target) => ({ path: target.path, before: describe(null), after: describe(target.bytes) })), mutation: false };
    const planSha256 = sha256(JSON.stringify(stable(plan)));
    return { ...plan, planSha256, applyAction: commandAction([ONBOARDING_SCRIPT, "apply-partial-authority", "--root", root, "--profile", profile, "--source", source, "--plan-sha256", planSha256, "--activate"], true, true, PARTIAL_AUTHORITY_PLAN_SCHEMA, ["applied", "runtime-initialization-required", "kickoff-required"]) };
  } catch (error) {
    return { schema: PARTIAL_AUTHORITY_PLAN_SCHEMA, status: "inventory-unavailable", root, diagnostics: [diagnostic("$.artifacts", "partial_authority_inventory_unavailable", error.message, "repair unsafe or unreadable user paths before planning")] };
  }
}

// ---------------------------------------------------------------------------
// Reinstall after `project-uninstall` (W7-REINSTALL-AFTER-UNINSTALL; backlog
// 2026-10-30-no-route-back-to-install-after-project-uninstall, decision D206).
//
// The uninstall is content-preserving: it strips only the owned projection
// keys from the generated manifests/calibration (and the .codex agent files)
// and moves the plan-state file into its private retained store. Its journal
// records each stripped file's postimage digest. A project whose files still
// equal those postimages is "uninstalled": the route back is to re-insert the
// owned keys from the CURRENT source through the existing runtime-projection
// generator (the same one a fresh onboarding uses), bound to the journal digest
// and the source digest. A file the user changed since is a typed conflict and
// is never overwritten; the retained state file is restored, never dropped.
// ---------------------------------------------------------------------------
export const REINSTALL_AFTER_UNINSTALL = "after-uninstall";

export const UNINSTALL_RESTORABLE_STATE = /(?:^|\/)pipeline-state\.json$/u;

export function reinstallProjectionBaselines(root, intent, fs) {
  const baselines = currentRuntimeBaselines(root, intent, fs);
  for (const mirror of loadRuntimeProjectionV3OwnedKeys().neutralAuthorityMirrors ?? []) {
    const path = safePath(root, mirror.path, fs);
    if (fs.existsSync(path)) baselines[mirror.path] = { status: "present", bytes: decodeUtf8Strict(readBoundPhysicalFile(path, fs), mirror.path) };
  }
  return baselines;
}

export function replaceFileBytes(fs, path, bytes, mode) {
  const temporary = `${path}.reinstall-${randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(temporary, bytes, { flag: "wx", mode });
    fs.renameSync(temporary, path);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

export function hasOwnRuntime(root, fs) { return runtimePaths().some((relative) => fs.existsSync(safePath(root, relative, fs))); }

export const RUNTIME_CAPABILITY_PROBE_BYTES = "runtime-capability-probe";

// The seeded runner is the identity the onboarding actually ran under, echoed
// explicitly by every caller (ADR-0051/ADR-0057 R1). A literal fallback here
// is exactly how a Claude consumer used to end up with a Codex project; the
// decided fix (backlog: absent-runner-flag-silently-defaults-to-codex,
// candidate 1, fail closed) makes an absent runner a caller error instead.
//
// HISTORY (NOVA-RESTART-RUNNER-1): this and the other hardcoded `runner =
// "codex"` defaults below were once investigated for correction to
// `env.CLAUDECODE === "1" ? "claude" : "codex"`. That change was reverted: it
// directly cascades into breaking the historical regression test "omitting
// --runner keeps the historical Codex App-Server requirement"
// (project-onboarding-v3.test.mjs) and dozens of others whenever the process
// itself runs under Claude Code (CLAUDECODE=1) -- which is every session that
// could run this task or its own test suite. The prior CLOSED backlog item
// (onboarding-lifecycle-plan-hardcodes-the-codex-runner) had already declined
// this exact change for the same reason. The deferred question -- keep the
// literal, make it visible, or fail closed -- was decided by the follow-up
// backlog item above, and the regression test named there is now inverted to
// match: it asserts the omission is an error, not a preserved default.
export function freshIntent(runner, fs) {
  requireRunner(runner, "freshIntent");
  const registry = loadRunnerProfilesV3Registry();
  const humanApproval = machinePushApprovalPreference(fs) ?? "signature";
  return {
    schema: "pipeline.user.v3",
    language: { human_facing: "en", agent_facing: "en" },
    agent_runtime: "other",
    // A fresh project enables the runner that actually enrolled it. Other
    // runners can be enabled explicitly later through the V3 source authority;
    // seeding them here causes unused native targets to become mandatory.
    runners: { enabled: [runner], default: runner },
    routing: { profiles: clone(registry.profiles), duties: clone(registry.duties) },
    usage: { common_projection: "pipeline.runner-usage.v1", raw_persistence: "none" },
    autonomy: { push_policy: "gated", branch_model: "feature-branch", wip_limit: 3 },
    // `push_approval` is seeded from THIS MACHINE's remembered preference
    // (`machine-plane.mjs`'s `pushApprovalDefault`) when that plane is valid,
    // falling back to the fail-closed literal "signature" only when it is
    // absent/invalid -- exactly the situation in which the onboarding flow is
    // about to ask the question anyway (`withPendingPushApprovalSetupAsk`
    // below). Before this, the machine-scoped question's answer was recorded
    // ONLY in `machine.json` and in guidance text telling the agent to
    // hand-edit this file afterward -- an unenforced manual step, never
    // actually applied to a generated repository
    // (backlog: 2026-08-25-greenfield-onboarding-never-applies-the-machine-
    // push-approval-preference.md). The setting is the single control over
    // how a human clears a push, and with the key omitted the only way to
    // learn that "chat" exists at all was to read the plugin's source, which
    // is exactly what the 2026-08-09 greenfield runs did.
    // `security` is seeded BLOCKING (NVA-R33-SECGATEON, backlog:
    // 2026-08-28-seed-the-security-gate-on-now-that-its-satisfying-path-is-open.md).
    // It used to be seeded OFF, on grounds that are worth keeping rather than
    // erasing, because they explain WHY this is now safe rather than merely
    // asserting it is:
    //
    // NVA-R18-SCANBOOT (backlog: scanner-bootstrap-is-not-self-sufficient-for-a-
    // fresh-project, 2026-08-29) closed the two reasons `off` originally rested
    // on:
    //   - Reason 1 ("onboarding writes no `.gitignore`, so the push-gate
    //     evidence itself dirties a fresh consumer's tree") no longer holds:
    //     onboarding now seeds one (`PROJECT_IGNORE_SEED`, this file, covering
    //     `/scratch/`, `/evidence/`, `/project/pipeline-state.json`).
    //   - Reason 2 ("needs three external scanners a consumer machine need not
    //     have") is closed AS A BLOCKER: measured with no scanner reachable,
    //     every scanner reads `SKIPPED [binary_missing]`, the license check
    //     reads `SKIPPED [not-configured]`, and the verdict is CLEAN -> exit 0.
    //     A missing scanner does not fail the gate; each scanner's status is
    //     separately distinguishable in evidence as one of
    //     `passed`/`findings`/`not-configured`/`tool-unavailable`/
    //     `not-applicable` (`deriveReportStatus()`, security-scan.mjs).
    //     Semgrep's and license-check's own fallback configuration also now
    //     ships with the plugin (`security/semgrep/pipeline.yml`,
    //     `config/security/license-allowlist.default.json`) rather than only
    //     existing in the Pipeline's own repository, so a consumer that
    //     configures nothing of its own still gets a working, offline scan
    //     instead of a guaranteed ERROR.
    //   - A genuinely bare fresh consumer ships no
    //     `governance/security-controls/catalog.json`, so the real remaining
    //     "required capabilities" blocker (live only for a project that DOES
    //     ship its own catalog, this repository included per ADR-0015) does not
    //     apply to it either: an absent/unreadable catalog resolves to an empty
    //     required-capability plan, never a blocking verdict (proven in
    //     security-scan.test.mjs, "fresh consumer (no catalog)").
    //
    // The remaining, TRUE blocker the seeding item's own "Correction" section
    // found the same day -- reason 2's "own on-disk location" fallback resolves
    // fine from THIS repository's checkout but fails for an installed-plugin
    // consumer (`GITLEAKS_CONFIG_PATH` walks four directories up looking for a
    // repo root that does not exist there) -- is now ALSO closed: commit
    // `867d287a` fixed gitleaks config resolution for installed-plugin
    // deployments, and NVA-J-PUSHPREPGATE made `push-prepare.mjs` respect
    // `gates.security` (`isSecurityGateActive()`) instead of demanding evidence
    // unconditionally. Both are prerequisites this seed change depends on, not
    // reasoning original to it.
    //
    // `warn` is never the seeded value, and never will be by accident: guard-push
    // evaluates security findings into the SAME failure list it evaluates under
    // the PUSH gate's mode, which is `blocking`. A `warn` security gate would
    // therefore hard-block every consumer push while claiming to warn -- worse
    // than either `off` or `blocking`, and never a fallback to reach for here.
    gates: { dev_plan: "blocking", push: "blocking", human_approval: humanApproval, push_approval: humanApproval, security: "blocking", claude_md_max_lines: 200 },
    critic_export: clone(registry.criticExportPolicy),
    roles: { po: { display_label: "Human" } },
    session: { keep_awake: true },
    // Repository-data export is disabled until the PO explicitly selects
    // approved in the bundled first-answer round. The policy allowlist alone
    // never constitutes consent.
    advisor_export: { consent: "declined" },
  };
}

export function persistedPoAuthority(root, fs) {
  try {
    const path = safePath(root, projectAuthorityPaths(root, fs).state, fs);
    const before = fs.lstatSync(path);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
      || fs.realpathSync(path) !== path) {
      return { status: "unavailable" };
    }
    const bytes = fs.readFileSync(path);
    const after = fs.lstatSync(path);
    if (!after.isFile() || after.isSymbolicLink() || after.nlink !== 1
      || before.dev !== after.dev || before.ino !== after.ino
      || before.mode !== after.mode || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs || fs.realpathSync(path) !== path) {
      return { status: "unavailable" };
    }
    const state = JSON.parse(bytes.toString("utf8"));
    const continuity = state?.continuity?.authority;
    const lifecycle = derivePlanLifecycle(state, {
      ...(SHA256_RE.test(continuity?.prd?.sha256 ?? "")
        ? { planSha256: continuity.prd.sha256 }
        : {}),
      ...(SHA256_RE.test(continuity?.spec?.sha256 ?? "")
        ? { specSha256: continuity.spec.sha256 }
        : {}),
    });
    if (!lifecycle.ok) return { status: "drifted", nextAction: lifecycle.nextAction,
      lifecycleStatus: lifecycle.status, planPath: state.planApproval?.poGateAuthority?.planPath ?? state.activeFeature?.planPath ?? null };
    if (lifecycle.status === null) return { status: "absent", lifecycleStatus: null };
    if (lifecycle.status === "draft"
      || lifecycle.status === "awaiting-approval") {
      return { status: "absent", lifecycleStatus: lifecycle.status };
    }
    const approval = state.planApproval?.poGateAuthority;
    if (!SHA256_RE.test(approval?.planSha256 ?? "")
      || !SHA256_RE.test(approval?.specSha256 ?? "")
      || continuity?.prd?.path !== approval.planPath
      || continuity?.spec?.path !== approval.specPath) return { status: "drifted" };
    return {
      status: "observed",
      planPath: approval.planPath,
      specPath: approval.specPath,
      planSha256: approval.planSha256,
      specSha256: approval.specSha256,
      lifecycleStatus: lifecycle.status,
    };
  } catch {
    return { status: "unavailable" };
  }
}

function plannerEnvironmentForRunner(runner) {
  const env = { ...process.env };
  for (const key of ["CLAUDECODE", "ANTIGRAVITY_AGENT", "AI_AGENT", "CODEX_SESSION_ID", "CODEX_THREAD_ID"]) delete env[key];
  if (runner === "claude") env.CLAUDECODE = "1";
  else if (runner === "antigravity") env.ANTIGRAVITY_AGENT = "1";
  else env.CODEX_SESSION_ID = "project-onboarding-driver";
  return env;
}

export function observePoAuthorityRebind(root, fs, runner) {
  const unavailable = (reason) => ({ status: "unavailable", reason });
  const injectedValidator = typeof fs.validatePoGateAuthorityForRepository === "function";
  const validateAuthority = fs.validatePoGateAuthorityForRepository ?? validatePoGateAuthorityForRepository;
  const injectedPersisted = typeof fs.observePersistedPoAuthority === "function";
  const persisted = injectedPersisted
    ? fs.observePersistedPoAuthority(root)
    : persistedPoAuthority(root, fs);
  if (persisted.status === "drifted") return unavailable("persisted-authority-drift");
  if (persisted.status === "unavailable" && !injectedValidator) return unavailable("persisted-authority-unavailable");
  // A pristine kickoff or exact revoke-plan v2 postimage deliberately carries
  // no current approval. Re-validating historical State provenance as though
  // it were live PO authority recreates the design re-entry deadlock.
  if (persisted.status === "absent" && !injectedPersisted) return { status: "not-needed" };
  const authority = validateAuthority(persisted.status === "observed"
    ? {
      repoRoot: root,
      expectedPlanSha256: persisted.planSha256,
      expectedSpecSha256: persisted.specSha256,
    }
    : { repoRoot: root });
  if (authority?.ok === true) return { status: "not-needed" };
  if (authority?.code === "PO-GATE-PLAN-DIGEST-STALE") {
    return unavailable("plan-digest-stale");
  }
  // A PRD that never carried the technical Spec marker at all (or carries more
  // than one) has no recorded digest for a rebind to fold in, and the rebind
  // writer itself refuses this state (PO-REBIND-STATE): it requires an
  // existing approval, which a PRD that never carried the marker cannot have
  // reached. Offering the rebind route here would be offering a route already
  // known to refuse, so this is explicitly not-applicable rather than left to
  // fall through the inequality below alongside every other unrelated code.
  if (authority?.code === "PO-GATE-PRD-SPEC-MARKER-MISSING") {
    return { status: "not-applicable" };
  }
  if (authority?.code !== "PO-GATE-PRD-SPEC-MISMATCH") {
    return { status: "not-applicable" };
  }
  let writer;
  try {
    writer = PO_AUTHORITY_REBIND_WRITER;
    const info = fs.lstatSync(writer);
    if (!info.isFile() || info.isSymbolicLink() || fs.realpathSync(writer) !== writer) {
      throw new Error("unsafe PO authority writer");
    }
  } catch {
    return unavailable("writer-unavailable");
  }
  const planned = fs.spawnSync(process.execPath, [writer, "po-authority-rebind-plan"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    env: plannerEnvironmentForRunner(runner),
    maxBuffer: 2 * 1024 * 1024,
  });
  if (!isSuccessfulSpawn(planned)) {
    return planned?.error ? unavailable("planner-execution-unavailable") : unavailable("planner-rejected");
  }
  if (String(planned.stderr ?? "").trim() !== "") return unavailable("planner-protocol-violation");
  let plan;
  try {
    plan = JSON.parse(String(planned.stdout ?? ""));
  } catch {
    return unavailable("planner-malformed-output");
  }
  const action = plan?.applyAction;
  const expectedArgv = [
    writer,
    "po-authority-rebind-apply",
    "--plan-sha256",
    plan?.planSha256,
    "--updated-at",
    plan?.plannedAt,
    "--activate",
    "--runner",
    runner,
  ];
  if (!plan || typeof plan !== "object" || Array.isArray(plan)
    || plan.schema !== "pipeline.po-authority-rebind-plan.v1"
    || plan.root !== root
    || !SHA256_RE.test(plan.planSha256 ?? "")
    || typeof plan.plannedAt !== "string"
    || !Number.isFinite(Date.parse(plan.plannedAt))
    || new Date(plan.plannedAt).toISOString() !== plan.plannedAt
    || !action || typeof action !== "object" || Array.isArray(action)
    || action.executable !== process.execPath
    || JSON.stringify(action.argv) !== JSON.stringify(expectedArgv)
    || action.mutation !== true
    || action.requiresConfirmation !== true
    || action.requiresHostBoundary !== true) {
    return unavailable("planner-invalid-plan");
  }
  return {
    status: "required",
    nextAction: {
      kind: "command",
      executable: action.executable,
      argv: action.argv,
      mutation: true,
      requiresConfirmation: true,
      expected: {
        schema: "pipeline.po-authority-rebind-apply.v1",
        statuses: ["applied"],
      },
    },
  };
}

export function observePoAuthorityDecision(root, fs, runner) {
  let writer;
  try {
    writer = PO_AUTHORITY_REBIND_WRITER;
    const info = fs.lstatSync(writer);
    if (!info.isFile() || info.isSymbolicLink() || fs.realpathSync(writer) !== writer) {
      throw new Error("unsafe PO authority writer");
    }
  } catch {
    return { status: "unavailable" };
  }
  const planned = fs.spawnSync(process.execPath, [writer, "po-authority-decision-plan"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    env: plannerEnvironmentForRunner(runner),
    maxBuffer: 2 * 1024 * 1024,
  });
  if (!isSuccessfulSpawn(planned) || String(planned.stderr ?? "").trim() !== "") {
    return observePoProfileRepair(root, fs);
  }
  let plan;
  try { plan = JSON.parse(String(planned.stdout ?? "")); }
  catch { return { status: "unavailable" }; }
  const candidates = Array.isArray(plan?.candidates) ? plan.candidates : [];
  const actions = Array.isArray(plan?.selectionActions) ? plan.selectionActions : [];
  const specAction = actions.find((action) => action?.selectedCandidate === "spec");
  const prdAction = actions.find((action) => action?.selectedCandidate === "prd");
  const expectedSelectionArgv = [
    writer,
    "po-authority-decision-select",
    "--plan-sha256",
    plan?.planSha256,
    "--planned-at",
    plan?.plannedAt,
    "--selection",
    "spec",
    "--runner",
    runner,
  ];
  if (!plan || typeof plan !== "object" || Array.isArray(plan)
    || plan.schema !== "pipeline.po-authority-decision-plan.v1"
    || plan.root !== root || !SHA256_RE.test(plan.planSha256 ?? "")
    || typeof plan.plannedAt !== "string" || !Number.isFinite(Date.parse(plan.plannedAt))
    || new Date(plan.plannedAt).toISOString() !== plan.plannedAt
    || candidates.length !== 2
    || JSON.stringify(candidates.map((candidate) => candidate?.id).sort()) !== JSON.stringify(["prd", "spec"])
    || !specAction || specAction.status !== "available"
    || specAction.executable !== process.execPath
    || JSON.stringify(specAction.argv) !== JSON.stringify(expectedSelectionArgv)
    || specAction.mutation !== false || specAction.requiresConfirmation !== true
    || !prdAction || prdAction.status !== "unavailable" || prdAction.mutation !== false) {
    return { status: "unavailable" };
  }
  return {
    status: "required",
    nextAction: {
      kind: "command",
      executable: process.execPath,
      argv: [writer, "po-authority-decision-plan"],
      mutation: false,
      requiresConfirmation: false,
      expected: {
        schema: "pipeline.po-authority-decision-plan.v1",
        statuses: ["planned"],
      },
    },
  };
}

function observePoProfileRepair(root, fs) {
  const validateProfile = fs.validatePoGateProfileForRepository ?? validatePoGateProfileForRepository;
  const profile = validateProfile({ repoRoot: root });
  if (profile?.ok === true) return { status: "unavailable" };
  let writer;
  try {
    writer = PO_PROFILE_REPAIR_WRITER;
    const info = fs.lstatSync(writer);
    if (!info.isFile() || info.isSymbolicLink() || fs.realpathSync(writer) !== writer) {
      return { status: "unavailable" };
    }
  } catch {
    return { status: "unavailable" };
  }
  const planned = fs.spawnSync(process.execPath, [writer, "plan", "--root", root], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    maxBuffer: 2 * 1024 * 1024,
  });
  if (!isSuccessfulSpawn(planned) || String(planned.stderr ?? "").trim() !== "") {
    return { status: "unavailable" };
  }
  let plan;
  try { plan = JSON.parse(String(planned.stdout ?? "")); }
  catch { return { status: "unavailable" }; }
  const action = plan?.applyAction;
  const expectedArgv = [
    writer,
    "apply",
    "--root",
    root,
    "--plan-sha256",
    plan?.planSha256,
    "--activate",
  ];
  if (plan?.schema !== "pipeline.po-gate-profile-repair-plan.v1"
    || plan?.status !== "ready" || plan?.root !== root
    || !SHA256_RE.test(plan?.planSha256 ?? "")
    || action?.executable !== process.execPath
    || JSON.stringify(action?.argv) !== JSON.stringify(expectedArgv)
    || action?.mutation !== true || action?.requiresConfirmation !== true
    || action?.requiresHostBoundary !== true) {
    return { status: "unavailable" };
  }
  return {
    status: "profile-repair-required",
    nextAction: {
      kind: "command",
      executable: action.executable,
      argv: action.argv,
      mutation: true,
      requiresConfirmation: true,
      expected: {
        schema: "pipeline.po-gate-profile-repair-apply.v1",
        statuses: ["applied"],
      },
    },
  };
}

/**
 * This machine's remembered push-approval preference (`machine-plane.mjs`'s
 * `pushApprovalDefault`), or `null` when the machine plane is absent/invalid
 * -- i.e. exactly when `unresolvedMachinePushApprovalSetup()` above is true.
 * The single read both `freshIntent()` (seeding a NEW repository's
 * `pipeline.user.yaml`) and `withPendingPushApprovalSetupAsk()` (rendering
 * the per-repository confirm/override ask, pre-filled with this same value)
 * are built on, so the two can never disagree about what "the machine
 * default" currently is.
 */
export function machinePushApprovalPreference(fs) {
  const readPlane = fs.readMachinePlane ?? readMachinePlane;
  const result = readPlane();
  if (result.status !== "valid") return null;
  const value = result.plane?.pushApprovalDefault;
  return value === "chat" || value === "signature" ? value : null;
}

export function physicalTreeSnapshot(path, fs) {
  const rows = [];
  function visit(current, relative) {
    const info = fs.lstatSync(current);
    if (info.isSymbolicLink()) throw new Error("Git control tree contains a symbolic link");
    if (info.isDirectory()) {
      rows.push({ path: relative, kind: "directory", dev: String(info.dev), ino: String(info.ino) });
      for (const name of fs.readdirSync(current).sort()) {
        visit(join(current, name), relative ? `${relative}/${name}` : name);
      }
      return;
    }
    if (!info.isFile() || info.nlink !== 1) throw new Error("Git control tree contains an unsafe file");
    rows.push({
      path: relative,
      kind: "file",
      dev: String(info.dev),
      ino: String(info.ino),
      sha256: sha256(fs.readFileSync(current)),
    });
  }
  visit(path, "");
  return rows;
}
