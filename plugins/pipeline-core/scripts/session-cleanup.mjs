#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { assessWindowsPrivatePath } from "../lib/windows-private-state.mjs";
import { hasExpectedSpawnStatus, isSuccessfulSpawn } from "../lib/successful-spawn.mjs";

import { ProjectOnboardingReadyError, requireProjectOnboardingReady } from "../lib/project-onboarding-ready-gate.mjs";
import {
  KickoffError,
  applyOnboardingKickoffPromotionCleanupRecovery,
  applyOnboardingSessionCleanupPrivatization,
  bindOnboardingSessionCleanup,
  confirmOnboardingSessionCleanupPrivatization,
  planOnboardingKickoffPromotionCleanupRecovery,
  planOnboardingSessionCleanupPrivatization,
  readOnboardingSessionCleanupBinding,
  releaseOnboardingSessionCleanup,
  releaseOrphanSessionCleanupBinding,
} from "../lib/onboarding-continuity.mjs";
import {
  SessionCleanupRecoveryError,
  applySessionCleanupRecovery,
  planSessionCleanupRecovery,
  prepareSignedDescriptorCustody,
  buildSignedDescriptorCustodyPackage,
  verifySignedDescriptorCustodyPackage,
  applySignedDescriptorCustody,
} from "../lib/session-cleanup-recovery.mjs";
import {
  GOVERNANCE_RECOVERY_SOURCE_SCHEMA,
  GovernanceRecoveryReconciliationActionError,
  buildGovernanceRecoveryAction,
  buildGovernanceRecoveryRetry,
  preflightGovernanceRecoveryActionOutput,
  writeGovernanceRecoveryAction,
} from "../lib/governance-recovery-reconciliation-action.mjs";
import {
  WorktreeLifecycleError,
  canonicalJson,
  checkSessionHygiene,
  cleanupSession,
  finalizeTemporaryResource,
  inspectSessionClosure,
  inspectSessionOwnerRuntime,
  listActiveSessionDescriptors,
  loadSessionDescriptor,
  registerTemporaryIntent,
  retireSessionDescriptor,
  sealTemporaryResource,
  startSessionDescriptor,
} from "../lib/worktree-lifecycle.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { invokingRunnerFromEnv, resolveOwnSessionDescriptor } from "../lib/own-session-descriptor.mjs";

const USAGE = `Usage:
  session-cleanup.mjs start --repo <checkout> (or --root) [--session <safe-id>]
  session-cleanup.mjs plan-archive-orphan --repo <checkout> [--owner-nonce-file <0600-file>]
  session-cleanup.mjs archive-orphan --repo <checkout> --session-descriptor <id> --expected-descriptor-sha256 <sha256> --by <name> --reason <text> [--owner-nonce-file <0600-file>]
  session-cleanup.mjs status --repo <checkout>
  session-cleanup.mjs release-binding --repo <checkout>
  session-cleanup.mjs release-orphan-binding --repo <checkout> --by <name> --reason <reason>
  session-cleanup.mjs plan-privatization --repo <checkout>
  session-cleanup.mjs confirm-privatization --repo <checkout> --plan-sha256 <sha256> --accept
  session-cleanup.mjs apply-privatization --repo <checkout> --plan-sha256 <sha256> --activate
  session-cleanup.mjs plan-recovery --repo <checkout>
  session-cleanup.mjs plan-human-recovery --repo <checkout>
  session-cleanup.mjs prepare-descriptor-custody --repo <checkout> --session-descriptor <id>
  session-cleanup.mjs build-descriptor-custody --repo <checkout> --observation-file <private-json> --confirmation-file <private-json> --expires-at <UTC-time>
  session-cleanup.mjs verify-descriptor-custody --repo <checkout> --package-file <private-json> --proof-file <private-json>
  session-cleanup.mjs apply-descriptor-custody --repo <checkout> --package-file <private-json> --proof-file <private-json>
  session-cleanup.mjs apply-recovery --repo <checkout> --plan-sha256 <sha256> --activate [--event-out <repo-relative-path>]
  session-cleanup.mjs register-intent --repo <checkout> (--session <id> | --session-descriptor <id> --expected-descriptor-sha256 <sha256>) --resource-id <id> --type <scratch-file|scratch-directory> --path <absolute> --content-class <scratch|disposable-control|generated-output> --policy <unlink-file|remove-directory>
  session-cleanup.mjs finalize --repo <checkout> (--session <id> | --session-descriptor <id> --expected-descriptor-sha256 <sha256>) --resource-id <id> [--canary <relative-file>]
  session-cleanup.mjs seal --repo <checkout> (--session <id> | --session-descriptor <id> --expected-descriptor-sha256 <sha256>) --resource-id <id>
  session-cleanup.mjs cleanup --repo <checkout> (--session <id> | --session-descriptor <id> --expected-descriptor-sha256 <sha256>)
  session-cleanup.mjs hygiene --repo <checkout> (--session <id> | --session-descriptor <id> --expected-descriptor-sha256 <sha256>)

Mutating commands require a local --session-descriptor or
PIPELINE_SESSION_OWNER_NONCE/--owner-nonce-file <0600-file>. Cleanup validates
the complete manifest before removing any target. Hygiene is read-only and emits
a redacted receipt.

Every command accepts an optional --runner claude|codex, naming the invoking
runner explicitly for the project-onboarding readiness gate (ADR-0051). When
omitted, this CLI entry boundary derives it from CLAUDECODE in its own
environment, mirroring pipeline-start-preflight.mjs; an explicit --runner
always wins and an invalid explicit value fails closed.
`;
const HERE = dirname(fileURLToPath(import.meta.url));
const SESSION_CLEANUP_SCRIPT = fileURLToPath(import.meta.url);
// D52 (2): a refusal over another session's cleanup binding names the typed recovery that clears it.
const recoveryRoute = (repo) => `; read the typed recovery with node ${SESSION_CLEANUP_SCRIPT} plan-recovery --repo ${repo} (attended routes: plan-human-recovery) and run the action it names`;
const SESSION_POWER_SCRIPT = join(HERE, "session-power.mjs");
const POWER_RESULT_KEYS = new Set(["schema", "operation", "sessionId", "status", "revision", "failureClass", "observedAt"]);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * A failure to construct automatic cleanup is a PO decision point, never a
 * deletion permission. This deliberately creates no apply action: the PO can
 * retain the evidence or choose an attended host recovery after reviewing the
 * exact observed category.
 */
function planHumanRecovery(repo, dependencies = {}) {
  const planRecovery = dependencies.planSessionCleanupRecoveryFn
    ?? planSessionCleanupRecovery;
  let observed;
  try {
    const recovery = planRecovery({ rootDir: repo });
    observed = {
      status: typeof recovery?.status === "string" ? recovery.status : "observation-unavailable",
      code: null,
    };
  } catch (error) {
    observed = {
      status: "observation-unavailable",
      code: typeof error?.code === "string" && /^[A-Z0-9-]{3,80}$/u.test(error.code)
        ? error.code
        : "SESSION-CLEANUP-OBSERVATION-UNAVAILABLE",
    };
  }
  const candidates = [
    {
      id: "retain-and-observe",
      mutation: false,
      effect: "retain-exact-state",
      // PF-44: retaining is the absence of an action, so it has no command; the state stays partial.
      note: "no command: nothing is changed and onboarding stays partial; choose another candidate to clear it, or restart the session after a plugin update",
    },
  ];
  let offerAttendedRecovery = true;
  try {
    const listDescriptors = dependencies.listActiveSessionDescriptorsFn
      ?? listActiveSessionDescriptors;
    const descriptors = listDescriptors(repo);
    if (descriptors.length > 0) {
      const readBinding = dependencies.readOnboardingSessionCleanupBindingFn
        ?? readOnboardingSessionCleanupBinding;
      let targetSessionId = null;
      let expectedSha256 = null;
      try {
        const binding = readBinding({ rootDir: repo });
        targetSessionId = binding?.orphanBinding?.sessionCleanup?.sessionId ?? binding?.sessionCleanup?.sessionId ?? null;
        expectedSha256 = binding?.orphanBinding?.sessionCleanup?.descriptorSha256 ?? binding?.sessionCleanup?.descriptorSha256 ?? null;
      } catch {}
      if (targetSessionId) {
        const unrelated = descriptors.filter((d) => d.sessionId !== targetSessionId);
        if (unrelated.length > 0) {
          offerAttendedRecovery = false;
        }
        const matching = descriptors.find((d) => d.sessionId === targetSessionId);
        if (matching) {
          if (expectedSha256 && matching.descriptorSha256 !== expectedSha256) {
            offerAttendedRecovery = false;
          } else {
            const inspectOwner = dependencies.inspectSessionOwnerRuntimeFn
              ?? inspectSessionOwnerRuntime;
            const owner = inspectOwner(repo, matching.sessionId, {
              expectedDescriptorSha256: matching.descriptorSha256,
            });
            if (owner?.status !== "not-live") {
              offerAttendedRecovery = false;
            }
          }
        }
      } else {
        // If descriptors exist but no target session found, or more than one descriptor:
        const inspectOwner = dependencies.inspectSessionOwnerRuntimeFn
          ?? inspectSessionOwnerRuntime;
        for (const desc of descriptors) {
          const owner = inspectOwner(repo, desc.sessionId, {
            expectedDescriptorSha256: desc.descriptorSha256,
          });
          if (owner?.status !== "not-live") {
            offerAttendedRecovery = false;
            break;
          }
        }
      }
    }
  } catch {}
  // RF2A: a zero-authority orphan descriptor (unobservable owner, no manifest,
  // not the requester's own) is clearable by the typed, signature-free archive
  // action -- offered per exact descriptor + digest, never as a deletion.
  try {
    const planArchive = dependencies.planOrphanDescriptorArchiveFn ?? planOrphanDescriptorArchive;
    const offer = planArchive({
      rootDir: repo,
      scriptPath: SESSION_CLEANUP_SCRIPT,
      requesterOwnerNonce: dependencies.requesterOwnerNonce ?? null,
      requesterSessionId: dependencies.requesterSessionId ?? null,
      deps: dependencies,
    });
    for (const candidate of offer.candidates) {
      candidates.push({
        id: "archive-orphan-descriptor",
        mutation: false,
        effect: "archive-zero-authority-orphan-descriptor-without-signature",
        sessionId: candidate.sessionId,
        descriptorSha256: candidate.descriptorSha256,
        command: `node ${SESSION_CLEANUP_SCRIPT} archive-orphan --repo ${repo} --session-descriptor ${candidate.sessionId} --expected-descriptor-sha256 ${candidate.descriptorSha256} --by "<operator>" --reason "<reason>"`,
      });
    }
  } catch {}
  // Signed custody retains resource-bearing descriptors and exposes genuine preparation.
  try {
    for (const descriptor of listActiveSessionDescriptors(repo)) {
      const prepared = prepareSignedDescriptorCustody({ rootDir: repo, sessionId: descriptor.sessionId }, dependencies);
      candidates.push({ id: "signed-descriptor-custody", mutation: false, effect: "signed-descriptor-custody-retain-resources", preparation: prepared });
    }
  } catch {}
  if (offerAttendedRecovery) {
    candidates.push({
      id: "attended-host-recovery",
      mutation: false,
      effect: "requires-separate-po-confirmed-host-action",
      command: `node ${SESSION_CLEANUP_SCRIPT} release-orphan-binding --repo ${repo} --by "<operator>" --reason "<reason>"`,
    });
  }
  const payload = {
    schema: "pipeline.session-cleanup-human-recovery-plan.v1",
    status: "decision-required",
    root: repo,
    observed,
    candidates,
    // PF-44: the least-authority candidate that can actually clear the state comes first.
    recommended: ["archive-orphan-descriptor", "attended-host-recovery", "signed-descriptor-custody", "retain-and-observe"]
      .find((id) => candidates.some((candidate) => candidate.id === id)),
    automaticMutation: false,
  };
  return { ...payload, planSha256: sha256(JSON.stringify(payload)) };
}

/**
 * The descriptor-bound cleanup command is the one narrow close pathway that
 * already owns this session's lifecycle.  Drain power here, before deleting
 * any temporary resource or retiring its descriptor.  It invokes only the
 * shipped CLI with the persisted descriptor tuple; unbound legacy cleanup
 * sessions deliberately have no authority to address a power record.
 */
function sessionPowerCommand(repo, session, operation) {
  if (!session.descriptorSha256) return { status: "disabled" };
  const result = spawnSync(process.execPath, [SESSION_POWER_SCRIPT, operation,
    "--session-id", session.sessionId,
    "--expected-descriptor-sha256", session.descriptorSha256], {
    cwd: repo,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024,
  });
  if (!hasExpectedSpawnStatus(result, [0, 3])) {
    throw new WorktreeLifecycleError("WT-SESSION-POWER", "session-power command did not return a typed result");
  }
  let output;
  try { output = JSON.parse(String(result.stdout).trim()); } catch {
    throw new WorktreeLifecycleError("WT-SESSION-POWER", "session-power command returned malformed output");
  }
  if (!output || typeof output !== "object" || Array.isArray(output)
    || Object.keys(output).length !== POWER_RESULT_KEYS.size || Object.keys(output).some((key) => !POWER_RESULT_KEYS.has(key))
    || output.schema !== "pipeline.session-power-command-result.v1" || output.operation !== operation
    || output.sessionId !== session.sessionId
    || !new Set(["disabled", "unavailable", "starting", "active", "cleanup-pending", "stopped"]).has(output.status)
    || !Number.isSafeInteger(output.revision) || output.revision < 0
    || !(output.failureClass === null || typeof output.failureClass === "string")
    || typeof output.observedAt !== "string" || Number.isNaN(Date.parse(output.observedAt))) {
    throw new WorktreeLifecycleError("WT-SESSION-POWER", "session-power command returned an invalid result");
  }
  return output;
}

function drainSessionPower(repo, session) {
  if (!session.descriptorSha256) return;
  const recovered = sessionPowerCommand(repo, session, "recover");
  if (recovered.status === "cleanup-pending") {
    throw new WorktreeLifecycleError("WT-SESSION-POWER", "session-power recovery requires manual cleanup before session cleanup");
  }
  const stopped = sessionPowerCommand(repo, session, "stop");
  if (stopped.status === "cleanup-pending" || new Set(["starting", "active"]).has(stopped.status)) {
    throw new WorktreeLifecycleError("WT-SESSION-POWER", "session-power did not reach a closable state");
  }
}

// RF2A (ALFRED-RF2A-20261004): typed, signature-free ARCHIVE of an orphaned
// zero-authority session descriptor. These two verbs deliberately never consult
// onboarding readiness -- the session they unblock is, by definition, the one
// that is not ready -- and have their own closed flag grammar.
import { applyOrphanDescriptorArchive, planOrphanDescriptorArchive } from "../lib/session-cleanup-recovery.mjs";
import { inspectOrphanArchiveEligibility } from "../lib/worktree-lifecycle.mjs";

/**
 * The requester's own capability, when it presents one: the owner nonce from
 * --owner-nonce-file or PIPELINE_SESSION_OWNER_NONCE. It is only used to REFUSE
 * archiving the requester's own descriptor; absence is not an error.
 */
function requesterOwnerNonce(flags, env, io = {}) {
  if (flags["owner-nonce-file"]) return ownerNonce(flags, env, io);
  return typeof env.PIPELINE_SESSION_OWNER_NONCE === "string" && env.PIPELINE_SESSION_OWNER_NONCE !== ""
    ? env.PIPELINE_SESSION_OWNER_NONCE
    : null;
}

/**
 * The running Claude session's OWN descriptor id (`claude-<CLAUDE_CODE_SESSION_ID>`, the id the
 * session hook gives the descriptor it creates), or null when the env names no usable session.
 * That descriptor has a null owner runtime, so its owner status is `unavailable` and it is
 * otherwise indistinguishable from a crashed orphan; it is only used to REFUSE offering or
 * archiving the requester's own descriptor, so absence is not an error.
 */
function requesterSessionId(env, flags = {}) {
  // 17: the requester's own descriptor is derived for the runner that is invoking (an explicit --runner first, then the ambient markers),
  // not always as claude-<id>: a Codex process is `codex-<id>`, and Antigravity creates no descriptor (null, never a guess).
  return resolveOwnSessionDescriptor({ runner: invokingRunnerFromEnv(env, flags?.runner), env }).descriptorSessionId;
}

function parseArchiveArgs(argv) {
  const [command, ...rest] = argv;
  const allowed = command === "archive-orphan"
    ? new Set(["repo", "session-descriptor", "expected-descriptor-sha256", "by", "reason", "owner-nonce-file", "runner"])
    : new Set(["repo", "owner-nonce-file", "runner"]);
  const flags = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index];
    const value = rest[index + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) throw new Error(USAGE);
    const name = key.slice(2);
    if (name in flags) throw new Error(`Duplicate option: ${key}`);
    if (!allowed.has(name)) throw new Error(`Unknown option: --${name}`);
    flags[name] = value;
  }
  return { command, flags };
}

function parseArgs(argv) {
  if (["prepare-descriptor-custody", "build-descriptor-custody", "verify-descriptor-custody", "apply-descriptor-custody"].includes(argv[0])) {
    const [command, ...args] = argv, flags = {};
    const allowed = new Set(["repo", "runner", ...(command === "prepare-descriptor-custody" ? ["session-descriptor"] : command === "build-descriptor-custody" ? ["observation-file", "confirmation-file", "expires-at"] : ["package-file", "proof-file"])]);
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i]?.slice(2), value = args[i + 1];
      if (!args[i]?.startsWith("--") || !allowed.has(key) || value === undefined || value.startsWith("--") || Object.hasOwn(flags, key)) throw new Error(USAGE);
      flags[key] = value;
    }
    return { command, flags };
  }
  if (new Set(["plan-archive-orphan", "archive-orphan"]).has(argv[0])) return parseArchiveArgs(argv);
  const [command, ...rest] = argv;
  if (!new Set([
    "start", "status", "release-binding", "release-orphan-binding", "plan-privatization", "confirm-privatization", "apply-privatization",
    "plan-recovery", "plan-human-recovery", "apply-recovery",
    "register-intent", "finalize", "seal", "cleanup", "hygiene",
  ]).has(command)) throw new Error(USAGE);
  const flags = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index];
    if (key === "--activate" || key === "--accept") {
      const name = key.slice(2);
      if (flags[name] === true) throw new Error(`Duplicate option: ${key}`);
      flags[name] = true;
      index -= 1;
      continue;
    }
    const value = rest[index + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) throw new Error(USAGE);
    const name = key.slice(2);
    if (name in flags) throw new Error(`Duplicate option: ${key}`);
    flags[name] = value;
  }
  const common = new Set(["repo", "session", "session-descriptor", "expected-descriptor-sha256", "owner-nonce-file", "runner"]);
  const extra = command === "register-intent" ? ["resource-id", "type", "path", "content-class", "policy"]
    : new Set(["finalize", "seal"]).has(command) ? ["resource-id", "canary"] : [];
  const allowed = command === "start" ? new Set(["repo", "session", "runner"])
    : new Set(["status", "release-binding"]).has(command) ? new Set(["repo", "runner"])
      : command === "release-orphan-binding" ? new Set(["repo", "by", "reason", "runner"])
      : new Set(["plan-recovery", "plan-human-recovery", "plan-privatization"]).has(command) ? new Set(["repo", "runner"])
      : command === "confirm-privatization" ? new Set(["repo", "plan-sha256", "accept", "runner"])
      : command === "apply-recovery" ? new Set(["repo", "plan-sha256", "activate", "runner", "event-out"])
        : command === "apply-privatization" ? new Set(["repo", "plan-sha256", "activate", "runner"])
      : new Set([...common, ...extra]);
  for (const name of Object.keys(flags)) if (!allowed.has(name)) throw new Error(`Unknown option: --${name}`);
  return { command, flags };
}

function required(flags, name) {
  if (!flags[name]) throw new Error(`Missing --${name}\n${USAGE}`);
  return flags[name];
}

const RUNNERS = new Set(["claude", "codex", "antigravity"]);

/**
 * Resolve the invoking runner at this CLI entry boundary (ADR-0051): an
 * explicit --runner always wins; absent one, the ambient CLAUDECODE marker is
 * the legitimate source here (mirrors pipeline-start-preflight.mjs), and the
 * resolved value becomes an explicit argument to the gate from this point on
 * -- the gate itself never reads the environment
 * (ready-gate-env-var-runner-authority).
 */
function resolveRunner(flags, env) {
  if (flags.runner !== undefined) {
    if (!RUNNERS.has(flags.runner)) throw new Error(`Invalid --runner: ${flags.runner}\n${USAGE}`);
    return flags.runner;
  }
  return env.CLAUDECODE === "1" ? "claude" : (env.ANTIGRAVITY_AGENT === "1" || env.AI_AGENT === "antigravity") ? "antigravity" : "codex";
}

const NOT_APPLICABLE = Object.freeze({ state: "not-applicable" });
const RECOVERY_ACTION_RESULT_SCHEMA = "pipeline.session-cleanup-recovery-action-result.v1";
const GIT_OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

function observeRecoveryCandidate(repo, dependencies = {}) {
  if (dependencies.observeRecoveryCandidateFn) return dependencies.observeRecoveryCandidateFn(repo);
  const observe = (revision) => {
    const result = spawnSync("git", ["-C", repo, "rev-parse", "--verify", revision], {
      encoding: "utf8",
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const oid = String(result.stdout ?? "").trim();
    if (!isSuccessfulSpawn(result) || !GIT_OID.test(oid)) {
      throw new SessionCleanupRecoveryError(
        "WT-SESSION-RECOVERY-CANDIDATE",
        "recovery event requires an exact pre-action HEAD and tree",
      );
    }
    return oid;
  };
  return Object.freeze({ commit: observe("HEAD^{commit}"), tree: observe("HEAD^{tree}") });
}

function prepareRecoveryAction({ repo, planSha256, eventOutPath, dependencies }) {
  const candidate = observeRecoveryCandidate(repo, dependencies);
  const planRecovery = dependencies.planSessionCleanupRecoveryFn ?? planSessionCleanupRecovery;
  const plan = planRecovery({ rootDir: repo });
  if (plan?.status !== "ready" || plan.planSha256 !== planSha256) {
    throw new SessionCleanupRecoveryError(
      "WT-SESSION-RECOVERY-PLAN",
      "recovery event source does not match the current ready recovery plan",
    );
  }
  const stableCandidate = observeRecoveryCandidate(repo, dependencies);
  if (stableCandidate.commit !== candidate.commit || stableCandidate.tree !== candidate.tree) {
    throw new SessionCleanupRecoveryError(
      "WT-SESSION-RECOVERY-CANDIDATE-DRIFT",
      "recovery event candidate changed during planning",
    );
  }
  const buildAction = dependencies.buildGovernanceRecoveryActionFn ?? buildGovernanceRecoveryAction;
  const event = buildAction({
    schema: GOVERNANCE_RECOVERY_SOURCE_SCHEMA,
    recoveryPlanSha256: plan.planSha256,
    candidate,
    featureId: NOT_APPLICABLE,
    sessionId: NOT_APPLICABLE,
  });
  const preflightOutput = dependencies.preflightGovernanceRecoveryActionOutputFn
    ?? preflightGovernanceRecoveryActionOutput;
  preflightOutput({ rootDir: repo, eventOutPath });
  return event;
}

function ownerNonce(flags, env, { platform = process.platform, assessWindowsPrivate = assessWindowsPrivatePath } = {}) {
  if (flags["owner-nonce-file"] && env.PIPELINE_SESSION_OWNER_NONCE) {
    throw new Error("Use either --owner-nonce-file or PIPELINE_SESSION_OWNER_NONCE, not both");
  }
  if (flags["owner-nonce-file"]) {
    const path = flags["owner-nonce-file"];
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) {
      throw new Error("--owner-nonce-file must be a mode-0600 single-link regular file");
    }
    // Node synthesizes `.mode` on native Windows from the read-only attribute
    // alone, so a bare mode-bit comparison is meaningless there and fails
    // closed unconditionally; on win32 this defers to the shared native
    // DACL/owner assurance instead, mirroring afk-ledger.mjs:336-340.
    const secure = platform === "win32" ? assessWindowsPrivate(path).status === "secure" : (stat.mode & 0o077) === 0;
    if (!secure) throw new Error("--owner-nonce-file must be a mode-0600 single-link regular file");
    return readFileSync(path, "utf8").trimEnd();
  }
  if (env.PIPELINE_SESSION_OWNER_NONCE) return env.PIPELINE_SESSION_OWNER_NONCE;
  throw new Error("Command requires --owner-nonce-file or PIPELINE_SESSION_OWNER_NONCE");
}

function sessionOwner(repo, flags, env, io) {
  const descriptorId = flags["session-descriptor"];
  if (descriptorId) {
    if (flags.session || flags["owner-nonce-file"] || env.PIPELINE_SESSION_OWNER_NONCE) {
      throw new Error("--session-descriptor cannot be combined with --session or an external owner nonce");
    }
    if (!flags["expected-descriptor-sha256"]) throw new Error("--session-descriptor requires --expected-descriptor-sha256");
    return loadSessionDescriptor(repo, descriptorId, { expectedDescriptorSha256: flags["expected-descriptor-sha256"] });
  }
  if (flags["expected-descriptor-sha256"]) throw new Error("--expected-descriptor-sha256 requires --session-descriptor");
  return { sessionId: required(flags, "session"), ownerNonce: ownerNonce(flags, env, io), descriptorSha256: null };
}

// C73 S8 (E2): every other Pipeline script takes --root; here it is an exact alias of --repo, folded in before any of the grammars above sees the argv.
function aliasRootFlag(argv) {
  const at = argv.indexOf("--root", 1);
  if (at === -1) return argv;
  const repoAt = argv.indexOf("--repo", 1);
  if (repoAt === -1) return argv.map((word, index) => (index === at ? "--repo" : word));
  if (argv[repoAt + 1] !== argv[at + 1]) throw new Error(`--root and --repo name different paths (${argv[at + 1]} and ${argv[repoAt + 1]}); pass only one`);
  return argv.filter((_, index) => index !== at && index !== at + 1);
}

export function main(argv = process.argv.slice(2), env = process.env, dependencies = {}) {
  const { command, flags } = parseArgs(aliasRootFlag(argv));
  const repo = required(flags, "repo");
  const runner = resolveRunner(flags, env);
  const requireReady = dependencies.requireProjectOnboardingReadyFn ?? requireProjectOnboardingReady;
  const startDescriptor = dependencies.startSessionDescriptorFn ?? startSessionDescriptor;
  const checkHygiene = dependencies.checkSessionHygieneFn ?? checkSessionHygiene;
  const write = dependencies.writeFn ?? ((value) => process.stdout.write(value));
  let output;
  let exitCode = 0;
  if (command.endsWith("-descriptor-custody")) {
    const read = name => {
      const path = required(flags, name), info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 1024 * 1024 || (process.platform !== "win32" && (info.mode & 0o077))) throw new Error("SDC-PRIVATE-PATH");
      if (process.platform === "win32" && assessWindowsPrivatePath(path).status !== "secure") throw new Error("SDC-PRIVATE-PATH");
      return JSON.parse(readFileSync(path, "utf8"));
    };
    if (command === "prepare-descriptor-custody") output = prepareSignedDescriptorCustody({ rootDir: repo, sessionId: required(flags, "session-descriptor") }, dependencies);
    else if (command === "build-descriptor-custody") output = buildSignedDescriptorCustodyPackage({ observation: read("observation-file"), sessionEndedConfirmation: read("confirmation-file"), expiresAt: required(flags, "expires-at") });
    else {
      // Anchor comes only from an external trusted producer, never the proof or a CLI path.
      const anchor = dependencies.resolveDescriptorCustodyAnchorFn?.({ rootDir: repo }) ?? null;
      if (anchor === null) output = { schema: `pipeline.descriptor-custody-${command.startsWith("apply") ? "apply" : "verify"}-result.v1`, status: "unavailable", code: "SDC-ANCHOR", nextAction: "inspect-descriptor-custody" };
      else {
        const fn = command === "apply-descriptor-custody" ? applySignedDescriptorCustody : verifySignedDescriptorCustodyPackage;
        output = fn({ rootDir: repo, package: read("package-file"), proof: read("proof-file"), anchor }, dependencies);
      }
    }
    exitCode = ["prepared", "built", "verified", "archived", "already-archived"].includes(output.status) ? 0 : 1;
  } else if (command === "status") {
    const listDescriptors = dependencies.listActiveSessionDescriptorsFn
      ?? listActiveSessionDescriptors;
    const inspectOwnerRuntime = dependencies.inspectSessionOwnerRuntimeFn
      ?? inspectSessionOwnerRuntime;
    const descriptors = listDescriptors(repo).map((descriptor) => {
      const observed = inspectOwnerRuntime(repo, descriptor.sessionId, {
        expectedDescriptorSha256: descriptor.descriptorSha256,
      });
      if (!observed || typeof observed !== "object" || Array.isArray(observed)
        || observed.schema !== "pipeline.session-owner-status.v1"
        || observed.sessionId !== descriptor.sessionId
        || observed.descriptorSha256 !== descriptor.descriptorSha256
        || !new Set(["live", "not-live", "reused", "unavailable", "unobserved"]).has(observed.status)) {
        throw new WorktreeLifecycleError("WT-SESSION-OWNER-STATUS", "session owner status readback is invalid");
      }
      return {
        sessionId: observed.sessionId,
        descriptorSha256: observed.descriptorSha256,
        status: observed.status,
      };
    });
    output = {
      schema: "pipeline.session-cleanup-status.v1",
      status: "observed",
      descriptors,
    };
  } else if (command === "plan-archive-orphan") {
    // RF2A: read-only listing of the descriptors the zero-authority archive tier
    // may clear; never consults onboarding readiness.
    const planArchive = dependencies.planOrphanDescriptorArchiveFn ?? planOrphanDescriptorArchive;
    output = planArchive({
      rootDir: repo,
      scriptPath: SESSION_CLEANUP_SCRIPT,
      requesterOwnerNonce: requesterOwnerNonce(flags, env, { platform: dependencies.platform, assessWindowsPrivate: dependencies.assessWindowsPrivate }),
      requesterSessionId: requesterSessionId(env, flags),
      deps: dependencies,
    });
  } else if (command === "archive-orphan") {
    // RF2A: archive (never delete) one exact zero-authority orphan descriptor and
    // release the cleanup binding to it. No signature, no onboarding readiness:
    // the stuck session must be able to run this. Eligibility is re-proven at
    // apply time by the archive writer; anything with authority is refused with a
    // typed code naming the signed route.
    const applyArchive = dependencies.applyOrphanDescriptorArchiveFn ?? applyOrphanDescriptorArchive;
    output = applyArchive({
      rootDir: repo,
      sessionId: required(flags, "session-descriptor"),
      expectedDescriptorSha256: required(flags, "expected-descriptor-sha256"),
      by: required(flags, "by"),
      reason: required(flags, "reason"),
      requesterOwnerNonce: requesterOwnerNonce(flags, env, { platform: dependencies.platform, assessWindowsPrivate: dependencies.assessWindowsPrivate }),
      requesterSessionId: requesterSessionId(env, flags),
      deps: dependencies,
    });
  } else if (command === "plan-recovery") {
    const promotionRecovery = planOnboardingKickoffPromotionCleanupRecovery({ rootDir: repo });
    output = promotionRecovery.status === "not-applicable"
      ? planSessionCleanupRecovery({ rootDir: repo, requesterOwnerNonce: requesterOwnerNonce({}, env), requesterSessionId: requesterSessionId(env, flags) })
      : promotionRecovery;
  } else if (command === "plan-human-recovery") {
    output = planHumanRecovery(repo, { ...dependencies, requesterOwnerNonce: requesterOwnerNonce({}, env), requesterSessionId: requesterSessionId(env, flags) });
  } else if (command === "apply-recovery") {
    const planSha256 = required(flags, "plan-sha256");
    const planPromotionRecovery = dependencies.planOnboardingKickoffPromotionCleanupRecoveryFn
      ?? planOnboardingKickoffPromotionCleanupRecovery;
    const promotionRecovery = planPromotionRecovery({ rootDir: repo });
    const eventOutPath = flags["event-out"] ?? null;
    if (eventOutPath !== null && promotionRecovery.status !== "not-applicable") {
      throw new SessionCleanupRecoveryError(
        "WT-SESSION-RECOVERY-EVENT-UNSUPPORTED",
        "kickoff-promotion cleanup recovery does not emit a session-cleanup recovery action",
      );
    }
    // Only the injected bind seam is forwarded: the recovery code branches on the presence of
    // `deps.releaseOnboardingSessionCleanupFn`, so forwarding the whole dependency set would change its path.
    const recoveryDeps = dependencies.bindOnboardingSessionCleanupFn
      ? { bindOnboardingSessionCleanupFn: dependencies.bindOnboardingSessionCleanupFn }
      : {};
    if (eventOutPath === null) {
      output = promotionRecovery.status === "not-applicable"
        ? applySessionCleanupRecovery({ rootDir: repo, expectedPlanSha256: planSha256, activate: flags.activate === true, deps: recoveryDeps })
        : applyOnboardingKickoffPromotionCleanupRecovery({ rootDir: repo, expectedPlanSha256: planSha256, activate: flags.activate === true });
    } else {
      const event = prepareRecoveryAction({ repo, planSha256, eventOutPath, dependencies });
      const applyRecovery = dependencies.applySessionCleanupRecoveryFn ?? applySessionCleanupRecovery;
      const sourceResult = applyRecovery({
        rootDir: repo,
        expectedPlanSha256: planSha256,
        activate: flags.activate === true,
        deps: recoveryDeps,
      });
      if (sourceResult.status === "recovered" && sourceResult.mutated === false) {
        output = {
          schema: RECOVERY_ACTION_RESULT_SCHEMA,
          status: "source-replayed/event-not-emitted",
          sourceResult,
          eventOutPath,
        };
      } else if (sourceResult.status === "recovered" && sourceResult.mutated === true) {
        const writeEvent = dependencies.writeGovernanceRecoveryActionFn ?? writeGovernanceRecoveryAction;
        try {
          const published = writeEvent({ rootDir: repo, eventOutPath, event });
          output = {
            schema: RECOVERY_ACTION_RESULT_SCHEMA,
            status: "completed",
            sourceResult,
            eventOutPath,
            event: published.event,
          };
        } catch (error) {
          const buildRetry = dependencies.buildGovernanceRecoveryRetryFn ?? buildGovernanceRecoveryRetry;
          output = {
            schema: RECOVERY_ACTION_RESULT_SCHEMA,
            status: "source-complete/event-unavailable",
            sourceResult,
            code: error?.code ?? "GRRA-RECOVERY-OUTPUT-UNAVAILABLE",
            retry: buildRetry({ eventOutPath, event }),
          };
          exitCode = 2;
        }
      } else {
        output = {
          schema: RECOVERY_ACTION_RESULT_SCHEMA,
          status: "source-incomplete/event-not-emitted",
          sourceResult,
          eventOutPath,
        };
        exitCode = 2;
      }
    }
  } else if (command === "plan-privatization") {
    const planPrivatization = dependencies.planOnboardingSessionCleanupPrivatizationFn
      ?? planOnboardingSessionCleanupPrivatization;
    output = planPrivatization({ rootDir: repo });
  } else if (command === "apply-privatization") {
    const applyPrivatization = dependencies.applyOnboardingSessionCleanupPrivatizationFn
      ?? applyOnboardingSessionCleanupPrivatization;
    output = applyPrivatization({
      rootDir: repo,
      expectedPlanSha256: required(flags, "plan-sha256"),
      activate: flags.activate === true,
    });
    if (output.recovery === "owner-observation-recovery") {
      let lifecycleReady = false;
      try {
        requireReady({ rootDir: repo, intent: "bootstrap", runner });
        lifecycleReady = true;
      } catch {
        lifecycleReady = false;
      }
      const inspectOwner = dependencies.inspectSessionOwnerRuntimeFn
        ?? inspectSessionOwnerRuntime;
      let ownerStatus = "unavailable";
      try {
        const binding = readOnboardingSessionCleanupBinding({ rootDir: repo });
        if (binding.status === "bound" && binding.sessionCleanup !== null) {
          const observed = inspectOwner(repo, binding.sessionCleanup.sessionId, {
            expectedDescriptorSha256: binding.sessionCleanup.descriptorSha256,
          });
          if (observed?.status === "live" || observed?.status === "not-live" || observed?.status === "reused") {
            ownerStatus = observed.status;
          }
        }
      } catch {
        ownerStatus = "unavailable";
      }
      if (!lifecycleReady || ownerStatus === "unavailable") {
        output = {
          ...output,
          status: "blocked",
          lifecycleStatus: lifecycleReady ? "ready" : "unavailable",
          ownerObservation: ownerStatus,
        };
      }
    }
  } else if (command === "confirm-privatization") {
    const confirmPrivatization = dependencies.confirmOnboardingSessionCleanupPrivatizationFn
      ?? confirmOnboardingSessionCleanupPrivatization;
    output = confirmPrivatization({
      rootDir: repo,
      expectedPlanSha256: required(flags, "plan-sha256"),
      accept: flags.accept === true,
    });
  } else if (command === "start") {
    requireReady({ rootDir: repo, intent: "session", runner });
    const readBinding = dependencies.readOnboardingSessionCleanupBindingFn
      ?? readOnboardingSessionCleanupBinding;
    const bindCleanup = dependencies.bindOnboardingSessionCleanupFn
      ?? bindOnboardingSessionCleanup;
    // PF-50: a runner hook identity anchor (no owner process, no cleanup manifest) is not a cleanup session.
    const listDescriptors = dependencies.listActiveSessionDescriptorsFn
      ?? ((root) => listActiveSessionDescriptors(root, { excludeHookIdentity: true }));
    const loadDescriptor = dependencies.loadSessionDescriptorFn
      ?? loadSessionDescriptor;
    const retireDescriptor = dependencies.retireSessionDescriptorFn
      ?? retireSessionDescriptor;
    const binding = readBinding({ rootDir: repo });
    if (new Set(["closed-unbound", "design-unbound", "released"]).has(binding.status)) {
      const activeDescriptors = listDescriptors(repo);
      if (activeDescriptors.length !== 0) {
        throw new WorktreeLifecycleError(
          "WT-SESSION-UNBOUND-DESCRIPTOR",
          `an active cleanup descriptor exists outside a bindable continuity state${recoveryRoute(repo)}`,
        );
      }
      output = {
        ok: true,
        code: "WT-SESSION-NOT-REQUIRED",
        bindingStatus: binding.status,
      };
    } else if (binding.status === "closed-bound") {
      throw new WorktreeLifecycleError(
        "WT-SESSION-RECOVERY-REQUIRED",
        `the closed cleanup binding must complete its typed recovery before a new session starts${recoveryRoute(repo)}`,
      );
    } else if (binding.status === "bound") {
      if (flags.session && flags.session !== binding.sessionCleanup.sessionId) {
        throw new WorktreeLifecycleError(
          "WT-SESSION-BINDING",
          `requested session ID conflicts with the persisted cleanup descriptor ${binding.sessionCleanup.sessionId}; start without --session to resume that binding${recoveryRoute(repo)}`,
        );
      }
      // RF2B: never silently adopt a FOREIGN bound descriptor. When the bound
      // descriptor is a zero-authority orphan that is not this requester's own
      // (no owner nonce / --session match), starting would leave the single
      // binding slot pointing at somebody else's descriptor, so refuse with a
      // typed code that names the archive action instead. Own, observable and
      // authority-bearing descriptors keep today's reuse behaviour.
      const inspectEligibility = dependencies.inspectOrphanArchiveEligibilityFn
        ?? inspectOrphanArchiveEligibility;
      // Foreignness is only PROVABLE when the requester presents an identity
      // (an owner nonce) that is not the descriptor's own; an identity-less
      // `start` is the documented resume form and stays a reuse.
      const presentedNonce = requesterOwnerNonce(flags, env, {
        platform: dependencies.platform,
        assessWindowsPrivate: dependencies.assessWindowsPrivate,
      });
      const verdict = presentedNonce === null ? null : inspectEligibility(repo, binding.sessionCleanup.sessionId, {
        expectedDescriptorSha256: binding.sessionCleanup.descriptorSha256,
        requesterOwnerNonce: presentedNonce,
        requesterSessionId: flags.session,
      });
      if (verdict?.status === "eligible") {
        throw new WorktreeLifecycleError(
          "WT-SESSION-FOREIGN-ORPHAN-BOUND",
          `the bound cleanup descriptor ${binding.sessionCleanup.sessionId} is a foreign zero-authority orphan; archive it first with "plan-archive-orphan" then "archive-orphan --session-descriptor ${binding.sessionCleanup.sessionId} --expected-descriptor-sha256 ${binding.sessionCleanup.descriptorSha256}"`,
        );
      }
      const reused = loadDescriptor(repo, binding.sessionCleanup.sessionId, {
        expectedDescriptorSha256: binding.sessionCleanup.descriptorSha256,
      });
      output = {
        ok: true,
        code: "WT-SESSION-REUSED",
        sessionId: reused.sessionId,
        descriptorSha256: reused.descriptorSha256,
      };
    } else {
      const activeDescriptors = listDescriptors(repo);
      if (activeDescriptors.length !== 0) {
        throw new WorktreeLifecycleError(
          "WT-SESSION-UNBOUND-DESCRIPTOR",
          `an active cleanup descriptor exists without a continuity binding${recoveryRoute(repo)}`,
        );
      }
      const started = startDescriptor(repo, { sessionId: flags.session });
      let persisted;
      try {
        persisted = bindCleanup({
          rootDir: repo,
          expectedStateSha256: binding.stateSha256,
          expectedRevision: binding.revision,
          sessionCleanup: {
            sessionId: started.sessionId,
            descriptorSha256: started.descriptorSha256,
          },
        });
      } catch (error) {
        try {
          retireDescriptor(repo, started);
        } catch {
          throw new WorktreeLifecycleError(
            "WT-SESSION-BIND-ROLLBACK",
            "cleanup binding failed and the new descriptor could not be retired",
          );
        }
        throw error;
      }
      output = {
        ok: true,
        code: persisted.mutated === false ? "WT-SESSION-REUSED" : "WT-SESSION-STARTED",
        sessionId: persisted.sessionCleanup.sessionId,
        descriptorSha256: persisted.sessionCleanup.descriptorSha256,
      };
    }
  } else if (command === "release-orphan-binding") {
    const by = required(flags, "by");
    const reason = required(flags, "reason");
    const releaseOrphan = dependencies.releaseOrphanSessionCleanupBindingFn
      ?? releaseOrphanSessionCleanupBinding;
    const result = releaseOrphan({
      rootDir: repo,
      by,
      reason,
      deps: dependencies,
    });
    output = { ok: true, code: "WT-SESSION-ORPHAN-BINDING-RELEASED", ...result };
  } else if (command === "release-binding") {
    // This is a narrow, exact post-cleanup CAS release.  Requiring general
    // onboarding readiness here creates a cycle when a legacy authority's
    // migration is blocked solely by the stale cleanup tuple that this command
    // is designed to release.  The closure receipt and persisted tuple below
    // remain the complete mutation authority.
    const readBinding = dependencies.readOnboardingSessionCleanupBindingFn
      ?? readOnboardingSessionCleanupBinding;
    const inspectClosure = dependencies.inspectSessionClosureFn
      ?? inspectSessionClosure;
    const releaseCleanup = dependencies.releaseOnboardingSessionCleanupFn
      ?? releaseOnboardingSessionCleanup;
    const binding = readBinding({ rootDir: repo });
    if (binding.status !== "bound") {
      output = { ok: true, code: "WT-SESSION-BINDING-ALREADY-RELEASED" };
    } else {
      const closure = inspectClosure(repo, binding.sessionCleanup.sessionId, {
        expectedDescriptorSha256: binding.sessionCleanup.descriptorSha256,
      });
      if (closure.status !== "closed") {
        throw new WorktreeLifecycleError(
          "WT-SESSION-CLOSURE-REQUIRED",
          "cleanup binding cannot be released without a completed closure receipt",
        );
      }
      releaseCleanup({
        rootDir: repo,
        expectedStateSha256: binding.stateSha256,
        expectedRevision: binding.revision,
        sessionCleanup: binding.sessionCleanup,
      });
      output = { ok: true, code: "WT-SESSION-BINDING-RELEASED" };
    }
  } else if (command === "hygiene") {
    const session = flags["session-descriptor"]
      ? sessionOwner(repo, flags, env, { platform: dependencies.platform, assessWindowsPrivate: dependencies.assessWindowsPrivate })
      : { sessionId: required(flags, "session") };
    output = checkHygiene(repo, { sessionId: session.sessionId });
  } else {
    const session = sessionOwner(repo, flags, env, { platform: dependencies.platform, assessWindowsPrivate: dependencies.assessWindowsPrivate });
    const nonce = session.ownerNonce;
    const ownedSessionId = session.sessionId;
    if (command === "register-intent") {
      const registered = registerTemporaryIntent(repo, {
        sessionId: ownedSessionId,
        ownerNonce: nonce,
        resourceId: required(flags, "resource-id"),
        type: required(flags, "type"),
        path: required(flags, "path"),
        contentClass: required(flags, "content-class"),
        soleCopy: false,
        cleanupPolicy: required(flags, "policy"),
      });
      output = { ok: true, code: "WT-TEMP-INTENT-REGISTERED", revision: registered.manifest.revision };
    } else if (command === "finalize") {
      const finalized = finalizeTemporaryResource(repo, {
        sessionId: ownedSessionId,
        ownerNonce: nonce,
        resourceId: required(flags, "resource-id"),
        canaryRelative: flags.canary,
      });
      output = { ok: true, code: "WT-TEMP-READY", revision: finalized.manifest.revision };
    } else if (command === "seal") {
      const sealed = sealTemporaryResource(repo, {
        sessionId: ownedSessionId,
        ownerNonce: nonce,
        resourceId: required(flags, "resource-id"),
      });
      output = { ok: true, code: "WT-TEMP-SEALED", revision: sealed.manifest.revision };
    } else {
      // Close's established descriptor-bound cleanup path drains the bounded
      // inhibitor first.  `cleanup-pending` aborts before touching manifest
      // resources or retiring the descriptor.
      let cleanupBinding = null;
      if (command === "cleanup") {
        drainSessionPower(repo, session);
        const authority = resolveProjectAuthorityPaths({ rootDir: repo });
        const statePath = authority.status === "ready"
          ? authority.state
          : (existsSync(join(repo, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);
        if (existsSync(join(repo, statePath))) {
          const readBinding = dependencies.readOnboardingSessionCleanupBindingFn
            ?? readOnboardingSessionCleanupBinding;
          const observed = readBinding({ rootDir: repo });
          if (observed.status === "bound") {
            if (observed.sessionCleanup.sessionId !== session.sessionId
              || observed.sessionCleanup.descriptorSha256 !== session.descriptorSha256) {
              throw new WorktreeLifecycleError(
                "WT-SESSION-BINDING",
                `cleanup descriptor does not match the persisted continuity binding ${observed.sessionCleanup.sessionId}${recoveryRoute(repo)}`,
              );
            }
            cleanupBinding = observed;
          }
        }
      }
      const cleanup = cleanupSession(repo, { sessionId: ownedSessionId, ownerNonce: nonce }, { allowAbsent: session.descriptorSha256 !== null });
      output = cleanup.receipt;
      if (cleanup.ok && session.descriptorSha256) {
        retireSessionDescriptor(repo, { sessionId: ownedSessionId, ownerNonce: nonce, descriptorSha256: session.descriptorSha256 });
        if (cleanupBinding !== null) {
          const inspectClosure = dependencies.inspectSessionClosureFn
            ?? inspectSessionClosure;
          const closure = inspectClosure(repo, session.sessionId, {
            expectedDescriptorSha256: session.descriptorSha256,
          });
          if (closure.status !== "closed") {
            throw new WorktreeLifecycleError(
              "WT-SESSION-CLOSURE-REQUIRED",
              "cleanup descriptor retired without a completed closure receipt",
            );
          }
          const releaseCleanup = dependencies.releaseOnboardingSessionCleanupFn
            ?? releaseOnboardingSessionCleanup;
          releaseCleanup({
            rootDir: repo,
            expectedStateSha256: cleanupBinding.stateSha256,
            expectedRevision: cleanupBinding.revision,
            sessionCleanup: cleanupBinding.sessionCleanup,
          });
        }
      }
      if (!cleanup.ok) exitCode = 2;
    }
  }
  write(canonicalJson(output));
  return exitCode || (output.ok === false ? 2 : 0);
}

const invokedDirectly = isDirectInvocation(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main();
  } catch (error) {
    const code = error instanceof WorktreeLifecycleError
      || error instanceof ProjectOnboardingReadyError
      || error instanceof KickoffError
      || error instanceof SessionCleanupRecoveryError
      || error instanceof GovernanceRecoveryReconciliationActionError
      ? error.code
      : "WT-ARGUMENT";
    const detail = error instanceof ProjectOnboardingReadyError
      ? "project onboarding readiness denied session creation"
      : error.message;
    process.stderr.write(`${code}: ${detail}\n`);
    process.exitCode = 2;
  }
}
