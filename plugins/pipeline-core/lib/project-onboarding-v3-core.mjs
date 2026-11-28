// SPDX-License-Identifier: SUL-1.0
// Guard module "project-onboarding-v3-core" (layer 0), split out of project-onboarding-v3.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash } from "node:crypto";
import { buildRootProjectCalibrationIdentity } from "./project-calibration-identity.mjs";
import { accessSync, closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, linkSync, readdirSync, realpathSync, readFileSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { observeOnboardingAppServer } from "./codex-onboarding-app-server.mjs";
import { observeCodexOnboardingCapabilities } from "./codex-onboarding-capabilities.mjs";
import { initializePoGateProfileReceipt, publishPoGateProfileReceipt } from "./po-gate-profile-publisher.mjs";
import { codexCustomAgentSeed, loadRuntimeProjectionV3OwnedKeys, planRuntimeProjectionV3 } from "./runtime-projection-v3.mjs";
import { NEUTRAL_CALIBRATION, NEUTRAL_MANIFEST } from "./project-authority.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { observeCompletedUninstallJournals } from "./project-uninstall.mjs";
import { uninstallWorkspacePath } from "./project-uninstall-workspace.mjs";
import { CRITICAL_HUMAN_PROOF_POLICY_PATH, CRITICAL_HUMAN_PROOF_POLICY_V1, CRITICAL_HUMAN_PROOF_POLICY_V3 } from "./critical-human-proof-policy.mjs";
import { readMachinePlane } from "./machine-plane.mjs";

export const SOURCE = "pipeline.user.yaml";

export const SCHEMA = "pipeline.project-onboarding.v4";

export const SOURCE_RECOVERY_SCHEMA = "pipeline.project-onboarding-source-recovery.v1";

export const MANIFEST_REPAIR_PLAN_SCHEMA = "pipeline.project-onboarding-manifest-repair-plan.v1";

export const REINSTALL_PLAN_SCHEMA = "pipeline.project-onboarding-reinstall-plan.v1";

const SAFE_RELATIVE = /^(?!\/)(?!.*(?:^|\/)\.\.?($|\/))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/u;

export const AUTHENTICATED_MANIFEST_REPAIRS = new WeakMap();

export const ONBOARDING_SCRIPT = fileURLToPath(new URL("../scripts/project-onboarding-v3.mjs", import.meta.url));

export const MIGRATION_SCRIPT = fileURLToPath(new URL("../scripts/runner-profile-migration-v3.mjs", import.meta.url));

export const MANIFEST_REPAIR_SCHEMA = "pipeline.project-onboarding-manifest-repair-plan.v1";

export function sha256(value) { return createHash("sha256").update(value).digest("hex"); }

export function diagnostic(path, code, message, repair) { return { path, code, message, repair }; }

function bytesOf(value) { return Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8"); }

export function describe(bytes) {
  if (bytes === null) return { status: "absent", sha256: null, byteLength: 0 };
  const raw = bytesOf(bytes);
  return { status: "present", sha256: sha256(raw), byteLength: raw.byteLength };
}

export function decodeUtf8Strict(bytes, label) {
  const raw = bytesOf(bytes);
  let decoded;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    throw new Error(`${label} is not valid UTF-8`);
  }
  if (Buffer.from(decoded, "utf8").compare(raw) !== 0) throw new Error(`${label} is not canonical UTF-8`);
  return decoded;
}

export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}

export function deps(overrides = {}) {
  return {
    accessSync, closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
    linkSync, readdirSync, realpathSync, readFileSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync,
    spawnSync, observeCodexOnboardingCapabilities, observeOnboardingAppServer,
    initializePoGateProfileReceipt, publishPoGateProfileReceipt,
    homedir, tmpdir, readMachinePlane: () => readMachinePlane({ homedirFn: overrides.homedir ?? homedir }), environment: process.env,
    ...overrides,
  };
}

export function safeRoot(rootDir, fs) {
  if (typeof rootDir !== "string" || rootDir.length === 0) throw new Error("root must be a non-empty path");
  const requested = resolve(rootDir);
  const info = fs.lstatSync(requested);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("root must be a real directory, not a symbolic link");
  const root = fs.realpathSync(requested);
  const osTempRoot = fs.realpathSync(resolve(fs.tmpdir()));
  if (root === osTempRoot) throw new Error("root must not be the operating system temporary directory");
  return root;
}

export function safePath(root, relative, fs) {
  if (!SAFE_RELATIVE.test(relative)) throw new Error(`unsafe project-relative path: ${relative}`);
  const target = resolve(root, relative);
  if (!target.startsWith(`${root}${sep}`)) throw new Error(`path escapes project root: ${relative}`);
  let cursor = root;
  for (const part of relative.split("/")) {
    cursor = join(cursor, part);
    if (!fs.existsSync(cursor)) break;
    const info = fs.lstatSync(cursor);
    if (info.isSymbolicLink()) throw new Error(`project path contains a symbolic link: ${relative}`);
    if (cursor !== target && !info.isDirectory()) throw new Error(`project path has a non-directory parent: ${relative}`);
  }
  return target;
}

/** The completed uninstall journal of this root whose owned-key postimages still describe the files on disk, or null. */
export function observeUninstalledState(root, fs) {
  let repository; let journals;
  try {
    repository = discoverRepository(root, { spawn: fs.spawnSync });
    journals = observeCompletedUninstallJournals({ rootDir: root, commonDir: repository.commonDir });
  } catch { return null; }
  for (const entry of journals) {
    const states = entry.journal.actions.filter((action) => action.kind === "owned-keys" && !uninstallWorkspacePath(action)).map((action) => {
      let current = null;
      try { const path = safePath(root, action.path, fs); if (fs.existsSync(path)) current = readBoundPhysicalFile(path, fs); } catch { current = null; }
      const actualSha256 = current === null ? null : sha256(current);
      return { action, path: action.path, current, expectedSha256: action.afterSha256, actualSha256, state: actualSha256 === null ? "missing" : actualSha256 === action.afterSha256 ? "match" : "edited" };
    });
    if (states.some((entryState) => entryState.state === "match")) return { repository, entry, states };
  }
  return null;
}

export function runtimePaths() { return loadRuntimeProjectionV3OwnedKeys().targets.map((target) => target.path).sort(); }

export function sameIdentity(expected, path, fs) {
  try {
    const actual = fs.lstatSync(path);
    return !actual.isSymbolicLink()
      && actual.isFile()
      && actual.nlink === 1
      && String(actual.dev) === expected.dev
      && String(actual.ino) === expected.ino;
  } catch {
    return false;
  }
}

export function fileIdentity(info) {
  return info && !info.isSymbolicLink() && info.isFile() && info.nlink === 1
    ? { dev: String(info.dev), ino: String(info.ino) }
    : null;
}

export function directoryIdentity(info) {
  return info && !info.isSymbolicLink() && info.isDirectory()
    ? { dev: String(info.dev), ino: String(info.ino) }
    : null;
}

export function readBoundPhysicalFile(path, fs, { optional = false } = {}) {
  let fd;
  try {
    let before;
    try { before = fileIdentity(fs.lstatSync(path)); } catch (error) {
      if (optional && error?.code === "ENOENT") return null;
      throw error;
    }
    if (!before) throw new Error("project file is not a single-link physical file");
    fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const opened = fileIdentity(fs.fstatSync(fd));
    if (!opened || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new Error("project file identity changed before read");
    }
    const bytes = fs.readFileSync(fd);
    const after = fileIdentity(fs.fstatSync(fd));
    if (!after || after.dev !== opened.dev || after.ino !== opened.ino || !sameIdentity(opened, path, fs)) {
      throw new Error("project file identity changed during read");
    }
    return bytesOf(bytes);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// The three PO gate profiles the kickoff flow collects, verbatim and complete.
const KICKOFF_PROFILES = Object.freeze(["epic", "feature", "mini"]);

// The seeded gate chapter. A manifest WITHOUT a `gates` section leaves every
// gate reading it inert: `gateConfig()` returns null for an absent section
// (lib/manifest.mjs), and guard-devplan.mjs exits 0 on a falsy gate -- so a
// freshly onboarded project used to run with no plan gate at all while its
// `pipeline.user.yaml` said `dev_plan: blocking`. The chapter below is what
// makes a new project state which gates are actually live.
//
// `dev-plan` is seeded in `blocking`, and that is what makes a new project ASK
// its human before implementation starts: guard-devplan.mjs exits 1 (a report
// the tool call survives) in `warn` and 2 (a refusal) in `blocking`, so a `warn`
// seed cannot keep implementation from beginning -- the reported defect was
// exactly that a fresh project wrote its first implementation file without the
// PO ever being asked
// (backlog/items/2026-08-07-a-promoted-feature-can-never-pass-the-plan-gate.md).
//
// `blocking` is only defensible because the satisfying path was MEASURED end to
// end in a real temporary root before this seed was changed, not read off the
// code: onboarding -> runtime -> kickoff -> kickoff promotion -> `submit-plan
// --by <name> --profile <epic|feature|mini>` (exit 0) -> `approve-plan --by
// <name>` (exit 0) -> `set-phase --phase implementation` (exit 0), after which
// the same non-exempt implementation write the gate refused is admitted (guard
// exit 0). That measurement predates the design-package-first lifecycle: for
// epic and feature, `submit-plan` now refuses with
// ARCHITECTURE-DESIGN-PACKAGE-REQUIRED until the draft PRD carries the
// architecture design package, and the sequence is submit-plan, present-plan,
// approve-plan, set-phase implementation. The two conditions the path does depend on are already
// satisfied by the seeded artifacts: the active PRD declares the repository PO
// language once (`<!-- po-language: en -->`) and binds the neighbouring spec.md
// digest once (`<!-- technical-spec-sha256: ... -->`), which is what the kickoff
// seed writes and what a hand-authored replacement PRD must preserve.
//
// `push` is seeded `blocking` for the same reason and to the same standard, and
// not before (2026-08-09). The defect it closes is the one the PO found in BOTH
// greenfield runs: `pipeline.user.yaml` seeds `gates.push: blocking`, so the
// consumer is told the gate is live, while guard-push.mjs reads the MANIFEST and
// exits 0 on an absent gate -- a push then succeeded in a project whose own
// calibration promised it could not. One of those runs even attempted
// `approve-push`, was correctly refused for missing proof, and pushed anyway.
// A gate a project declares and does not enforce is worse than no gate.
//
// The satisfying path was MEASURED end to end in a real temporary root, not read
// off the code, and every step of it is reachable with SHIPPED commands:
//   1. the human configures a real verify command (the seeded placeholder exits 1
//      by design and says so -- this step is required of them anyway);
//   2. `node <plugin>/scripts/verify-evidence-producer.mjs --out
//      evidence/verify-latest.json` writes the candidate-bound evidence the gate
//      demands (agent-executable; it refuses rather than writing when the verify
//      command fails, so the artifact can never claim a pass that did not happen);
//   3. the human chooses how a push is cleared -- `gates.push_approval` in
//      `pipeline.user.yaml`, ADR-0056, defaulting to `signature`;
//   4. `materialize-push-threat-model` creates the artifact the approval binds
//      (agent-executable, then human-reviewed);
//   5. `approve-push --by <name> --remote <remote> --destination <full-ref>`,
//      plus the three proof flags in `signature` mode.
// After (5) the same push the guard refused is admitted (guard exit 0).
//
// The measurement is also what found the reason this could not have been seeded
// earlier even if someone had tried: in `chat` mode -- the mode ADR-0056 exists
// to give a human WITHOUT key management -- `approve-push` refused every fresh
// consumer with CRITICAL-PROOF-POLICY-KIND-REQUIRED, because it consulted the
// policy file's `requiredKinds` before the operator's stand-down. Fixed in
// scripts/pipeline-state.mjs (`verifyCriticalHumanProof`); without that fix this
// seed WOULD be the unsatisfiable gate this chapter must not create.
//
// `security` is seeded `blocking` too (NVA-R33-SECGATEON, 2026-08-29), now that
// its satisfying path in a brand-new project has actually been established --
// see the seeding comment on `freshIntent()`'s `gates` literal above for the
// full chain of prerequisites this depends on. It is `automated`, never
// `human`: the same command that satisfies it also produces the evidence
// guard-push.mjs reads, with no separate approval step.
const DEV_PLAN_BLOCKING_GATE = "gates:\n"
  // The refusal itself reports the lifecycle state but not the whole command
  // sequence out of it, so the enforcing artifact carries it.
  + "  # Human plan approval. Implementation writes are REFUSED until the PO has\n"
  + "  # approved this feature's plan and the phase has been switched:\n"
  + "  # For epic/feature, first author the architecture design package in the draft\n"
  + "  # PRD, then the agent runs:\n"
  + "  #   pipeline-state submit-plan --by <name> --profile <epic|feature|mini>\n"
  + "  #   pipeline-state prepare-seal\n"
  + "  #   pipeline-state present-plan --by <name> --review-receipt <path>\n"
  + "  # The PO signs with the one command present-plan returns; then the agent runs\n"
  + "  # what pipeline-state inspect names:\n"
  + "  #   pipeline-state approve-plan\n"
  + "  #   pipeline-state materialize-architecture\n"
  + "  #   pipeline-state set-phase --phase implementation\n"
  + "  dev-plan:\n    mode: blocking\n    type: human\n"
  // Same shape, same reason: the refusal reports what is missing but not the whole
  // sequence out of it, so the enforcing artifact carries it.
  + "  # Human push approval. `git push` is REFUSED until this commit carries passing,\n"
  + "  # candidate-bound verify evidence AND the PO has approved this exact commit:\n"
  + "  #   verify-evidence-producer --out evidence/verify-latest.json\n"
  + "  #   pipeline-state materialize-push-threat-model\n"
  + "  #   pipeline-state approve-push --by <name> --remote <remote> --destination <full-ref>\n"
  + "  # How a human clears it is one setting, gates.push_approval in pipeline.user.yaml:\n"
  + "  # \"signature\" (default) also demands --proof-request/--proof-authority/--proof;\n"
  + "  # \"chat\" lets them clear it in-session. Set it to \"off\" here to disable the gate.\n"
  + "  push:\n    mode: blocking\n    type: human\n"
  // Same shape again: the refusal reports which finding is missing or stale but
  // not the command that regenerates it, so the enforcing artifact carries it.
  // This gate is AUTOMATED, not human: there is no separate approval step, only
  // the scan itself.
  + "  # Automated security scan. `git push` is REFUSED (same guard-push.mjs check as\n"
  + "  # the push gate above) until this commit carries fresh, candidate-bound security\n"
  + "  # evidence -- run this from a clean, committed working tree:\n"
  + "  #   security-scan --root .\n"
  + "  # A machine missing the external scanners (gitleaks/semgrep/osv-scanner/license-\n"
  + "  # check) still reaches a CLEAN, non-blocking verdict: each scanner reports SKIPPED\n"
  + "  # rather than failing the gate (deriveReportStatus(), security-scan.mjs).\n"
  + "  security:\n    mode: blocking\n    type: automated\n";

// Per PO profile. All three resolve to the same live chapter -- the
// differentiation surface exists (the profile is a real input on the
// partial-authority path), and the satisfying path above was measured
// separately for epic, feature and mini with the same outcome, so there is no
// measured reason to give them different modes.
const FRESH_GATE_CHAPTERS = Object.freeze({
  epic: DEV_PLAN_BLOCKING_GATE,
  feature: DEV_PLAN_BLOCKING_GATE,
  mini: DEV_PLAN_BLOCKING_GATE,
});

export function freshGateChapter(profile = null) {
  return KICKOFF_PROFILES.includes(profile) ? FRESH_GATE_CHAPTERS[profile] : DEV_PLAN_BLOCKING_GATE;
}

// Greenfield onboarding has no profile yet: the kickoff collects the goal, and
// the profile is only bound later, at kickoff promotion. The profile-neutral
// chapter is therefore the seeded default, and a caller that DOES hold an
// explicit PO profile (the partial-authority reconstruction) passes it.
export function freshManifestBytes(profile = null) {
  return "schema: pipeline.manifest.v0\n"
    + "language:\n  human_facing: en\n"
    + freshGateChapter(profile)
    + "modelRouting:\n  legacy:\n    model: legacy\n    effort: low\n";
}

// The honest consumer-project calibration for `.claude/pipeline.json`, byte-
// identical to what freshBaselines() below seeds for a non-host-managed fresh
// project. This is exported so runner-profile-migration-v3.mjs's slim V3
// runtime initialization can seed the SAME factual root identity for an ORDINARY
// consumer project's runtime targets -- as opposed to
// SLIM_V3_RUNTIME_SEEDS[".claude/pipeline.json"] there, which is the private
// overlay's own calibration and is correct only for a private overlay
// activating itself. Without this, a consumer project whose portable-seed step
// ran before its runtime-initialization step (the ordinary greenfield order)
// would have its `.claude/pipeline.json` seeded from the overlay literal the
// moment runtime initialization finds it still absent.
export function freshCalibrationValue(rootDir, fs, hostManaged = false) {
  const identity = buildRootProjectCalibrationIdentity({ rootDir, deps: fs ?? {} });
  return {
    project: identity.project,
    projectIdentity: { schema: identity.schema, kind: identity.status === "resolved" ? identity.kind : "unavailable", rootSha256: identity.rootSha256 },
    verify: null, handover: "docs/state.md", autonomy: "gated", branchModel: "feature-branch",
    repositoryMode: hostManaged ? "host-managed" : "local-only", worktree: "optional", stakes: "standard",
    constraints: [hostManaged ? "Codex owns .git and .codex; configure project verification before release." : "Configure project-specific verification before release."],
  };
}

// Materializes `project/critical-human-proof.json` at onboarding time,
// unconditionally of `gates.push_approval` (ADR-0056) -- that setting is
// read from `pipeline.user.yaml`, which a human may edit at any point after
// onboarding, so the policy file cannot be seeded conditionally on a mode
// that has not been chosen yet.
//
// Backlog: 2026-08-09-critical-human-proof-not-materialized-for-signature-mode.
// A fresh project had NO `project/critical-human-proof.json` at all, so
// `readCriticalHumanProofPolicy` saw an empty `requiredKinds`, and
// `verifyCriticalHumanProof` refused the very first `approve-push` with
// `CRITICAL-PROOF-POLICY-KIND-REQUIRED` -- demanding the project declare
// `push` as proof-requiring in exactly the configuration (a freshly onboarded
// project) where nobody had yet had the chance to. The seeded manifest gate
// chapter (`freshGateChapter` above) already tells the operator `push` is
// blocking; this is the matching declaration the proof-policy reader needs to
// reach its own next real gate instead of refusing outright.
//
// `.v1`, `requiredKinds: ["push"]` only, no trust anchor -- UNLESS `fs` is
// supplied and THIS MACHINE already has a signing key
// (`detectExistingLocalTrustAnchor()` below, read-only: the machine plane's
// `poKeyDirectory` and its `trust-policy.json`). When one is found, the
// anchor is seeded into the SAME transaction as the rest of this file's
// bytes -- `.v3`'s `trustAnchors`, carrying only the key's public digest and
// its own `keyReference`, never a filesystem path -- so the first human
// override this project ever needs does not discover the anchor's absence as
// an unexplained circularity (backlog: 2026-08-28-onboarding-must-bootstrap-
// the-trust-anchor-once.md). This REUSES an already-existing key; it never
// creates one (only the PO ever runs `po-human-approval.mjs setup`,
// `collectPushApprovalPreferenceAction()`'s guidance above) and every write
// site for this file's bytes uses `flag: "wx"` (create-only), so an existing
// `project/critical-human-proof.json` is never silently replaced either way.
// No `fs` (a caller that predates this parameter, or a context with no
// filesystem access) falls back to exactly the original no-anchor seed.
//
// When no anchor is found -- no machine key yet, or `fs` withheld -- the
// seed stays `.v1`, `requiredKinds: ["push"]` only: no waiver, no trust
// anchor, no kind beyond the one gate this seed already turns on. A project
// that wants more (a waiver, a kind beyond `push`) edits this file itself --
// gate-strength protected (GS-2), by design, same as every other change to
// its own strength.
export function freshCriticalHumanProofPolicyBytes(fs = null) {
  const anchor = fs ? detectExistingLocalTrustAnchor(fs) : null;
  if (anchor) {
    // `waivedKinds` is REQUIRED on every v2/v3 document by
    // readCriticalHumanProofPolicy()'s own exactKeys() shape check
    // (critical-human-proof-policy.mjs) -- an absent field there is not "no
    // waivers", it is `!Array.isArray(value.waivedKinds)`, which fails the
    // whole document as CRITICAL-PROOF-POLICY-INVALID. Omitting it here once
    // seeded a v3 anchor that this repository's OWN consumer refused to read
    // -- authorizeHumanGuardOverrideBySignature() then still fell through to
    // HGO-TRUST-ANCHOR-MISSING, reproducing the exact deadlock this function
    // exists to prevent (measured live: scratch/probe-trust-anchor-shape.mjs,
    // backlog 2026-08-28-onboarding-must-bootstrap-the-trust-anchor-once.md).
    return `${JSON.stringify({
      schema: CRITICAL_HUMAN_PROOF_POLICY_V3,
      requiredKinds: ["push"],
      waivedKinds: [],
      trustAnchors: [{ keyReference: anchor.keyReference, publicKeySha256: anchor.publicKeySha256 }],
    }, null, 2)}\n`;
  }
  return `${JSON.stringify({ schema: CRITICAL_HUMAN_PROOF_POLICY_V1, requiredKinds: ["push"] }, null, 2)}\n`;
}

// Materializes the committed project settings seed. Runner cache paths are
// intentionally excluded: they are machine-local permissions materialized via
// the digest-bound merge into ignored settings.local.json.
export function freshSettingsJsonBytes() {
  return "{}\n";
}

export function freshBaselines(intent, { rootDir, hostManaged = false, profile = null, fs = null } = {}) {
  const baselines = {
    ".claude/settings.json": { status: "present", bytes: freshSettingsJsonBytes() },
    // The seeded verify command FAILS until a human configures it. The previous
    // seed (`git diff --check`) was chosen to be HEAD-independent so it could
    // never fail before the user's first commit -- which made a brand-new
    // project report a green verification contract while owning no tests at
    // all, indistinguishable from a satisfied one everywhere downstream (stop
    // hook, Goldfish submission, candidate binding). An unconfigured contract
    // must be visibly unconfigured, so the placeholder exits non-zero and names
    // exactly what to replace and where. `node` is used rather than a shell
    // builtin because the runtime executing this command is guaranteed present
    // on every host the Pipeline runs on, on Windows as well.
    ".claude/pipeline.json": { status: "present", bytes: `${JSON.stringify(freshCalibrationValue(rootDir, fs, hostManaged), null, 2)}\n` },
    ".claude/pipeline.yaml": { status: "present", bytes: freshManifestBytes(profile) },
    ".codex/config.toml": { status: "present", bytes: "" },
    ".codex/agents/implementor.toml": { status: "present", bytes: codexCustomAgentSeed("implementor") },
    ".codex/agents/critic.toml": { status: "present", bytes: codexCustomAgentSeed("critic") },
    ".codex/agents/critic-high-risk.toml": { status: "present", bytes: codexCustomAgentSeed("critic-high-risk") },
    ".codex/agents/browser-verifier.toml": { status: "present", bytes: codexCustomAgentSeed("browser-verifier") },
    ".codex/agents/consult-advisor.toml": { status: "present", bytes: "" },
  };
  const projection = planRuntimeProjectionV3(intent, { baselines });
  if (projection.status !== "ready") throw new Error("fresh V3 runtime projection is invalid");
  for (const target of projection.targets.filter((entry) => entry.path.startsWith(".claude/"))) {
    if (target.after?.status !== "present" || typeof target.after.bytes !== "string") {
      throw new Error(`fresh V3 runtime target is invalid: ${target.path}`);
    }
    baselines[target.path] = { status: "present", bytes: target.after.bytes };
  }
  baselines[NEUTRAL_CALIBRATION] = {
    status: "present",
    bytes: baselines[".claude/pipeline.json"].bytes,
  };
  baselines[NEUTRAL_MANIFEST] = {
    status: "present",
    bytes: baselines[".claude/pipeline.yaml"].bytes,
  };
  baselines[CRITICAL_HUMAN_PROOF_POLICY_PATH] = {
    status: "present",
    bytes: freshCriticalHumanProofPolicyBytes(fs),
  };
  return baselines;
}

export function lifecycleDiagnostic(path, code, message, guidance = "") {
  return { path, code, message: String(message).replace(/[\r\n]+/gu, " "), guidance: String(guidance).replace(/[\r\n]+/gu, " ") };
}

export function commandAction(argv, mutation, requiresConfirmation, schema, statuses) {
  return { kind: "command", executable: "node", argv, mutation, requiresConfirmation, expected: { schema, statuses } };
}

/**
 * Append the identity this observation ran under to a self-referencing
 * onboarding-script argv, so executing the returned action verbatim can never
 * silently substitute a different runner (ADR-0051, ADR-0057 R1). `--intent` is
 * appended only when it differs from the "onboarding" default the receiving
 * command would apply anyway; carrying the default forward changes nothing.
 *
 * A caller with no runner in scope must not call this — that is the stop
 * condition, not a case to paper over with a literal.
 */
export function lifecycleArgv(argv, runner, intent = "onboarding") {
  if (typeof runner !== "string" || runner.length === 0) return argv;
  return intent === "onboarding" ? [...argv, "--runner", runner] : [...argv, "--runner", runner, "--intent", intent];
}

export const RESTART_EXPECTED_STATUSES = [
  "portable-seed-required", "runtime-initialization-required", "kickoff-required", "host-repository-init-required", "ready", "partial", "invalid", "unsafe",
  "migration-required", "adoption-required", "repository-mount-read-only", "repository-control-path-invalid", "git-capability-unavailable",
  "project-root-read-only", "repository-mode-unsupported", "repository-observation-unavailable", "session-capability-unavailable",
  "worktree-capability-unavailable", "runtime-target-read-only", "runtime-readback-unavailable", "projection-drift", "continuity-damaged",
  "continuity-observation-unavailable", "app-server-execution-denied", "app-server-not-running", "app-server-unavailable",
];

// PO decision 2026-08-19 (backlog: 2026-08-18-po-key-trust-anchor-onboarding.md,
// Option A): a machine that already answered the push-approval question above
// (a signing key already exists somewhere on this machine) still leaves EVERY
// subsequent project on it with no propagated trust anchor -- nothing before
// this read the machine plane's already-known authority and offered to carry
// Observation stays read-only and never directly writes the protected policy.
// A recorded authority lacking its first repository anchor now selects the
// fixed Source-owned public-only planner. Its private plan/CAS writer lives
// in onboarding-init.mjs; no generic Edit/Write exemption or human file-edit
// ceremony is inferred. Unknown/first-key setup retains its separate route. Must not
// be read as touching PO-KEYDIR-01(A)'s repo-scoped-by-default directory
// decision (backlog: 2026-08-10-po-key-directory-default-should-be-repo-
// scoped-not-machine-wide.md) -- this is about the ANCHOR artifact, not
// where the private key lives -- and must not give po-gate-authority.mjs
// (submit-plan/approve-plan) any new dependency on signature-key
// infrastructure, which it has none of today and this change does not add.
// NVA-V1-KEYDIRPTR (backlog: 2026-08-28-a-dead-key-directory-pointer-is-
// permanent-and-silent.md): the four stops below used to all fold into an
// indistinguishable `null` -- a genuine "no machine key yet" (stops 1-2) was
// impossible for any caller to tell apart from "this machine HAS a key but
// the pointer to it is broken" (stops 3-4), a repairable fault. `status` is
// one of:
//   "no-plane"          -- no valid machine plane at all
//   "no-directory"       -- valid plane, but no poKeyDirectory recorded
//   "broken-pointer"     -- a directory IS recorded, but no readable
//                           trust-policy.json resolves there (the directory
//                           itself may no longer exist, or it exists but the
//                           file inside it is missing)
//   "malformed-policy"   -- the file resolves and parses, but its shape
//                           (keyReference/publicKeySha256) is invalid
//   "found"              -- a usable anchor was located; `anchor` is set
// The first two are the genuine no-key case `freshCriticalHumanProofPolicyBytes`'s
// bare v1 fallback exists for and must keep seeding exactly as before; the
// latter two are a dead reference, not an absence -- Direction #1 of the
// backlog item this closes.
export function observeLocalTrustAnchorPointer(fs) {
  const readPlane = fs.readMachinePlane ?? readMachinePlane;
  const plane = readPlane();
  if (plane.status !== "valid") return { status: "no-plane", anchor: null };
  const directory = plane.plane?.poKeyDirectory;
  if (typeof directory !== "string" || directory.length === 0) return { status: "no-directory", anchor: null };
  const path = join(directory, "trust-policy.json");
  if (!fs.existsSync(path)) return { status: "broken-pointer", anchor: null, directory };
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(path, "utf8")); } catch { return { status: "malformed-policy", anchor: null, directory }; }
  if (typeof parsed?.keyReference !== "string" || parsed.keyReference.length === 0) return { status: "malformed-policy", anchor: null, directory };
  if (typeof parsed?.publicKeySha256 !== "string" || !/^[a-f0-9]{64}$/u.test(parsed.publicKeySha256)) return { status: "malformed-policy", anchor: null, directory };
  return {
    status: "found",
    anchor: {
      directory, keyReference: parsed.keyReference, publicKeySha256: parsed.publicKeySha256,
      humanName: typeof parsed.humanName === "string" && parsed.humanName.length > 0 ? parsed.humanName : null,
    },
  };
}

// Thin, behavior-preserving wrapper: every pre-existing caller
// (`freshCriticalHumanProofPolicyBytes`, `withPendingTrustAnchorGuidanceAsk`)
// keeps reading a bare anchor-or-null exactly as before. A caller that needs
// to tell a broken pointer apart from a genuine no-key machine calls
// `observeLocalTrustAnchorPointer` directly instead.
function detectExistingLocalTrustAnchor(fs) {
  return observeLocalTrustAnchorPointer(fs).anchor;
}
