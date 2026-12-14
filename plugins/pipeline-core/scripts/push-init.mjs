#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

/**
 * push-init.mjs -- NVA-V4-PUSHDRIVER.
 *
 * One command that drives the push path from a clean candidate to the point of
 * signature, the way onboarding-init.mjs already drives project-onboarding-v3.mjs's
 * chain to completion in one invocation instead of an agent hand-running each step
 * (docs/push-release-flow.md, "Layer 1b" through "Layers 2+3"). The human is asked
 * exactly once -- at the signature -- and this driver structurally cannot pass that
 * point: see "WHY THIS IS NOT A nextAction DRIVER" and "THE SIGNATURE BOUNDARY" below.
 *
 * WHY THIS IS NOT A nextAction DRIVER, UNLIKE onboarding-init.mjs. onboarding-init.mjs
 * is generic BECAUSE project-onboarding-v3.mjs already implements a `nextAction`-emitting
 * state machine across every one of its ~31 subcommands -- the driver only ever reads
 * that field and never reasons about what any individual status means. No equivalent
 * protocol exists across the push path: check-doc-reconciliation.mjs, push-gate-
 * satisfiability.mjs and push-prepare.mjs are three independent, already-shipped,
 * READ-ONLY report generators (per their own header comments), none of which emits
 * `nextAction`, and this task's own briefing forbids changing any of them ("orchestrate
 * them as they are"). So this driver instead holds one FIXED, three-step sequence taken
 * directly from docs/push-release-flow.md's own layer ordering (1b, then the satisfiability
 * preflight, then the full prepare report) -- not open-ended interpretation of arbitrary
 * future states, the same narrow kind of domain knowledge onboarding-init.mjs itself
 * already holds about its own bootstrap `inspect` call. It never interprets WHY any given
 * precondition failed, never invents a fix, and never runs a remedy on the caller's
 * behalf -- every failing check is reported with the id/message/remedy the underlying
 * script itself already produces, verbatim. The cheap satisfiability report can always be
 * combined with reconciliation because it is repository-policy-shaped rather than bound
 * to a commit. A failed reconciliation stops before `pushPrepareReport()`: reconciliation
 * deliberately checks substantive commit S while push preparation checks later record
 * commit R, so combining their failures would silently mix candidates. Once reconciliation
 * is green (or absent in a consumer project), a red satisfiability result uses inspection
 * mode to collect the remaining R-bound preparation failures without moving HEAD.
 *
 * WHY TWO OF THE THREE STEPS ARE IN-PROCESS IMPORTS, NOT SUBPROCESS SPAWNS. push-gate-
 * satisfiability.mjs and push-prepare.mjs live in this SAME directory, are pure,
 * synchronous, side-effect-free functions (`assessPushGateSatisfiability()` /
 * `pushPrepareReport()`, both already exported for reuse -- push-gate-satisfiability.mjs's
 * own header calls itself "FAMILY, NOT DUPLICATION" of push-prepare.mjs for exactly this
 * kind of composition), and -- decisively -- push-prepare.mjs's own CLI mode prints a JSON
 * report followed by human-readable copy-paste text on the SAME stdout stream once the
 * report is ready, which is not a clean subprocess-JSON boundary to parse. Importing the
 * exported functions directly avoids that brittleness entirely and is the identical reuse
 * pattern push-gate-satisfiability.mjs already uses to reuse push-prepare.mjs's own checks.
 * check-doc-reconciliation.mjs, by contrast, lives outside plugins/ entirely
 * (harness/scripts/), is genuinely OPTIONAL per project (see below), and is spawned as a
 * real subprocess against `--root <root>`, matching its own documented CLI contract rather
 * than importing a private library seam across that boundary.
 *
 * WHY LAYER 1b IS CONDITIONAL. check-doc-reconciliation.mjs is this repository's own
 * self-application tooling (ADR-0015) for reconciling ADR-governed paths, not a portable
 * part of the plugin distribution: it lives at `<project-root>/harness/scripts/`, a path
 * that will not exist in an arbitrary consumer project this plugin is installed into. This
 * driver checks for its existence AT THE TARGET PROJECT ROOT (never the plugin's own
 * install directory) before attempting to run it; when absent, Layer 1b is skipped, not
 * failed -- a consumer project without this file has nothing to reconcile against by
 * construction. When present, `--base` AND `--candidate` both become required flags on THIS
 * driver too: the underlying tool declares "no default range" by design (its own header,
 * point 2: "BOTH REQUIRED, no defaults"), and inventing either here would be exactly the kind
 * of domain-knowledge decision ("which commit governs this candidate", "which commit IS the
 * candidate") this driver has no business making on a human's behalf.
 *
 * WHY `--candidate` STOPPED BEING THE INVENTED LITERAL `"HEAD"` (NVA-B-PUSHINIT-1). An
 * earlier version of this file hardcoded `--candidate` to the literal ref `"HEAD"`, reasoning
 * it was "definitionally the same candidate every other step below binds to". That is true of
 * every OTHER step, but check-doc-reconciliation.mjs's own contract (its header, point (ii))
 * requires `--candidate` and `--record-ref` to be able to name DIFFERENT commits: a
 * reconciliation record naming candidate X cannot live inside X's own tree, since writing the
 * record changes the tree, which changes X's own hash. The real flow this must serve commits
 * the substantive work as S, then commits a reconciliation record on top as R naming S -- so
 * by the time this driver runs, S is an ANCESTOR of HEAD, not HEAD itself, and which ancestor
 * it is is exactly the kind of domain fact this driver does not invent for `--base` either.
 * `--candidate` is therefore now an explicit, required-when-Layer-1b-applies input, mirroring
 * `--base` exactly (same "base-required"-shaped precondition, now "candidate-required" too).
 * `--record-ref` stays OPTIONAL and defaults to HEAD when the caller omits it -- that default
 * is not invented domain knowledge, it is inherited verbatim from check-doc-reconciliation.mjs's
 * own documented default (its header, point (ii): "optional, defaults to HEAD"), and it matches
 * the real flow above: the reconciliation record R that names candidate S is, by construction,
 * committed last, so HEAD is where a caller normally expects to find it.
 *
 * THE SIGNATURE BOUNDARY (absolute; the one property this file must never lose). Once every
 * precondition is green, `pushPrepareReport()` already constructs the exact `authorize-
 * critical` command a human runs at their own terminal (po-human-approval.mjs,
 * `authorizeCriticalPushCommand()`) -- this driver's terminal `signature-required` outcome
 * carries that command's rendered lines VERBATIM, for the caller to hand to the PO, and
 * NEVER executes it, never spawns it, never imports `po-human-approval.mjs` at all. There is
 * no code path in this file that can reach that script. Separately, and structurally, the
 * command `pushPrepareReport()` builds is itself refused by `guard-lifecycle-ready.mjs`'s
 * `isHumanPoSigningCommand()` for ANY `po-human-approval.mjs authorize-critical` invocation
 * regardless of flags (see this driver's own test suite, which asserts this against the
 * REAL guard function, not a description of it) -- so even a caller who tried to run the
 * presented text as a Bash tool call would be refused at the guard layer too. The `approve-
 * push` / `git push` lines `pushPrepareReport()` also renders are carried through purely as
 * forward-looking information for a LATER, separate invocation after a human has produced
 * and consumed the signature elsewhere -- this driver never runs them either.
 *
 * RE-ENTRANCY. Reconciliation and satisfiability are read-only. `pushPrepareReport()` has
 * one documented mutation: on the ordinary path it may fold a stale, pending approval
 * state write into its own commit before checking cleanliness. This driver permits that
 * fold only after the preceding layers are green. A red reconciliation returns before
 * preparation; a red satisfiability result uses inspection mode. Either red path is
 * read-only. Repeating an unchanged red attempt is byte-identical; repeating after a
 * permitted fold converges on the folded candidate and its normal evidence checks.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { attachRunbookLink } from "../lib/runbook-link.mjs";
import { describeArchitectureCurrencyRefusal, inspectArchitecturePushCurrency } from "../lib/architecture-push-currency.mjs";
import { classifyVerifiedDeliveryTail } from "../lib/critic-course-admission.mjs";
import { checkpointApprovalMode, checkCheckpointPushApproval, classifyCheckpointPorcelain } from "../lib/checkpoint-push-approval.mjs";
import { criticalProofWaiverFor } from "../lib/critical-human-proof-policy.mjs";
import { resolveCriticalApprovalCommonDir, withPushApprovalForDestination } from "../lib/critical-action-authorization.mjs";
import { LEGACY_STATE, NEUTRAL_STATE, resolveAuthorityArtifactPath, resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { boundedCopySafeCommand, renderHumanCopySafeCommand } from "../lib/copy-safe-command.mjs";
import { gateConfig, loadManifest } from "../lib/manifest.mjs";
import { classifyPushDestination, readPushTargetFacts, validCheckpointIntent } from "../lib/push-destination-policy.mjs";
import { pipelineOwnedRemedy } from "../lib/pipeline-owned-files.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { pushPrepareWaitGuidance } from "../lib/signed-proof-wait.mjs";
import { archiveStaleCriticalPushMirrors } from "../lib/push-prepare-core.mjs";
import { PUSH_TRANSPORT_KINDS, readPushTransport, recordPushTransport } from "../lib/machine-plane.mjs";
import { resolveAuditStore } from "../lib/audit-store-resolve.mjs";
import { resolveRecordedKeyPath, sshIdentityCommand } from "../lib/git-cmd-core.mjs";
import { resolveSecurityRemoteIdentity } from "../lib/security-remote-identity.mjs";
import { assessPushGateSatisfiability as realAssessPushGateSatisfiability } from "./push-gate-satisfiability.mjs";
import { pushPrepareReport as realPushPrepareReport, resolveEvidenceProjectDir } from "./push-prepare.mjs";
import { buildLateVerifyRecoveryAction, readState } from "./pipeline-state.mjs";
import { assessPushHookBackstop as realAssessPushHookBackstop } from "./check-clone-provisioning.mjs";
import { criticCoverageAdvisory, listUncoveredCriticRecords } from "./dispatch-record-write.mjs";
import { buildPrMergeCliArgs, buildPrMergePrepareFlags, prMergeResultFields, validatePushInitPrMergeArgs, withPrFlowTargetHint } from "./push-prepare-cli-support.mjs";

export const SCHEMA = "pipeline.push-init.v1";
export const RECOVERY_SCHEMA = "pipeline.push-init-recovery.v1";
export const TARGET_SCHEMA = "pipeline.push-init-target.v1";
export const PUSH_INIT_SCRIPT_PATH = fileURLToPath(import.meta.url);

// Project-root-relative, never plugin-root-relative -- see the header comment "WHY LAYER 1b
// IS CONDITIONAL". A consumer project without this file simply has no Layer 1b to run.
export const RECONCILIATION_SCRIPT_RELATIVE_PATH = "harness/scripts/check-doc-reconciliation.mjs";

export function usage() {
  return "Usage: node plugins/pipeline-core/scripts/push-init.mjs --target --root <project-dir> [--by <name>] (read-only: names the configured push target and the exact push-init command from local git configuration, no network probe)\n       node plugins/pipeline-core/scripts/push-init.mjs --root <project-dir> --by <name> --remote <remote> --destination refs/heads/<branch> [--checkpoint | --base <ref> --candidate <ref> [--record-ref <ref>]] [--transport-kind ssh-key|credential-helper|configured-default [--transport-reference <key path or helper name>]] [--pr-merge [--pr-base <ref>] [--merge-method merge|squash|rebase] [--delete-remote-branch true|false]] [--full-output]\n--transport-reference value: ssh-key: path of the private key file (never its content); credential-helper: name of the configured Git credential helper; configured-default: none.";
}

const REFERENCE_HINTS = {
  "ssh-key": { meaning: "the path of the private key file, never its content", placeholder: "<path-to-private-key-file>" },
  "credential-helper": { meaning: "the name of the configured Git credential helper", placeholder: "<helper-name>" },
};

function missingReferenceMessage(kind) {
  const hint = REFERENCE_HINTS[kind];
  if (!hint) return `${kind} requires --transport-reference`;
  return `${kind} requires --transport-reference: the value is ${hint.meaning}. Example: node plugins/pipeline-core/scripts/push-init.mjs --root <project-dir> --by <name> --remote <remote> --destination refs/heads/<branch> --transport-kind ${kind} --transport-reference ${hint.placeholder}`;
}

export function parseArgs(argv) {
  const output = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--checkpoint") {
      output.checkpoint = true;
    } else if (arg === "--pr-merge") {
      output.prMerge = true;
    } else if (arg === "--target") {
      output.target = true;
    } else if (arg === "--full-output") {
      output.fullOutput = true;
    } else if (["--root", "--by", "--remote", "--destination", "--base", "--candidate", "--record-ref", "--pr-base", "--merge-method", "--delete-remote-branch"].includes(arg)) {
      const value = argv[index + 1];
      if (typeof value !== "string" || value === "" || value.startsWith("--")) return { error: `${arg} requires a value` };
      output[arg.slice(2)] = value;
      index += 1;
    } else if (arg === "--transport-kind" || arg === "--transport-reference") {
      const value = argv[index + 1];
      if (typeof value !== "string" || value === "" || value.startsWith("--")) return { error: `${arg} requires a value` };
      output[arg.slice(2)] = value;
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      output.help = true;
    } else {
      return { error: `unknown argument: ${arg}` };
    }
  }
  if (output.help) return output;
  const prErr = validatePushInitPrMergeArgs(output);
  if (prErr) return { error: prErr };
  // C74 W4b (F:127): --target answers the push target from the repository's own configuration; it needs the root, and the remote and destination are what it names.
  if (output.target === true) return typeof output.root === "string" && output.root !== "" ? output : { error: "--root is required" };
  // C28-ONBOARDING-QUESTIONS: the transport answer is one pair or nothing (configured-default takes no reference).
  if (output["transport-kind"] !== undefined || output["transport-reference"] !== undefined) {
    const kind = output["transport-kind"];
    const reference = output["transport-reference"] ?? null;
    if (!PUSH_TRANSPORT_KINDS.includes(kind)) return { error: `--transport-kind requires one of: ${PUSH_TRANSPORT_KINDS.join(", ")}` };
    if ((kind === "configured-default") !== (reference === null)) return { error: kind === "configured-default" ? "configured-default takes no --transport-reference" : missingReferenceMessage(kind) };
    output.transport = { kind, reference };
  }
  for (const required of ["root", "by", "remote", "destination"]) {
    if (typeof output[required] !== "string" || output[required] === "") return { error: `--${required} is required` };
  }
  return output;
}

/**
 * The exact argv this driver itself is invoked with, as a bare array -- the one thing an
 * agent or PO would actually type as a Bash tool call. Exported so the guard-admission
 * closure test in guard-lifecycle-ready.test.mjs (NVA-V4-PUSHDRIVER, mirroring NVA-CODEXARGV-1)
 * feeds the guard's real admission function a REAL emitted argv rather than a hand-typed
 * copy that could silently drift from what this file's own `parseArgs()` actually accepts.
 */
export function buildPushInitArgv({ root, by, remote, destination, base = null, candidate = null, recordRef = null, checkpoint = false, prMerge = false, prBase = null, mergeMethod = null, deleteRemoteBranch = null }) {
  const argv = ["--root", root, "--by", by, "--remote", remote, "--destination", destination];
  if (base !== null) argv.push("--base", base);
  if (candidate !== null) argv.push("--candidate", candidate);
  if (recordRef !== null) argv.push("--record-ref", recordRef);
  if (checkpoint) argv.push("--checkpoint");
  return [...argv, ...buildPrMergeCliArgs({ prMerge, prBase, mergeMethod, deleteRemoteBranch })];
}

function gitText(root, args, run) {
  const result = run("git", ["-C", root, ...args], { encoding: "utf8", timeout: 5000 });
  return result?.status === 0 && typeof result.stdout === "string" ? result.stdout.trim() : null;
}

/**
 * The checkpoint preflight does not produce or consume PO authority. It verifies
 * only the intentional lower-rigor contract and emits the one exact refspec the
 * guard will independently classify and audit at push time.
 */
export function driveCheckpointPushInit({
  rootDir,
  by,
  remote,
  destination,
  run = spawnSync,
  load = loadManifest,
  prepareDeps = {},
  pushPrepareReport = realPushPrepareReport,
  waiverFor = criticalProofWaiverFor,
  now = () => new Date().toISOString(),
} = {}) {
  const root = resolve(rootDir);
  const manifestResult = load(root);
  const pushGate = manifestResult?.status === "ok" ? gateConfig(manifestResult.manifest, "push") : null;
  let checkpointWaiver = null;
  try { checkpointWaiver = waiverFor(root, "push"); } catch { checkpointWaiver = null; }
  const approvalMode = checkpointApprovalMode({ pushGate, waiver: checkpointWaiver });
  const signatureMode = approvalMode === "signature";
  const sourceRef = gitText(root, ["symbolic-ref", "-q", "HEAD"], run);
  const classification = classifyPushDestination({
    manifestStatus: manifestResult?.status,
    policy: manifestResult?.manifest?.pushDestinationPolicy,
    binding: { ok: true, remote, sourceRef, destination },
  });
  const checks = [];
  checks.push({
    id: "checkpoint-push-gate",
    ok: manifestResult?.status === "ok" && pushGate?.mode !== "off" && Boolean(pushGate),
    message: manifestResult?.status !== "ok"
      ? "the loaded manifest is absent or invalid; checkpoint policy cannot be selected."
      : !pushGate || pushGate.mode === "off"
        ? "an active push gate is required for the checkpoint policy."
        : "the push gate is active.",
  });
  checks.push({ id: "checkpoint-destination", ok: classification.lane === "feature-checkpoint", message: classification.reason ?? "configured feature checkpoint destination." });
  const statusResult = run("git", ["-C", root, "status", "--porcelain"], { encoding: "utf8", timeout: 5000 });
  const rawStatus = statusResult?.status === 0 && typeof statusResult.stdout === "string" ? statusResult.stdout : null;
  let stateRelPath = null;
  if (signatureMode) {
    try { stateRelPath = resolveAuthorityArtifactPath("state", { rootDir: root }).relPath; } catch { stateRelPath = null; }
  }
  const porcelain = rawStatus !== null
    ? classifyCheckpointPorcelain(rawStatus, stateRelPath ? [stateRelPath] : [])
    : { clean: false, approvalRecordOnly: false };
  const workingTreeClean = porcelain.clean || (signatureMode && porcelain.approvalRecordOnly);
  const trimmedStatus = rawStatus === null ? "" : rawStatus.trim();
  const ownedRemedy = !workingTreeClean && trimmedStatus ? pipelineOwnedRemedy(trimmedStatus, root) : null;
  checks.push({ id: "working-tree-clean", ok: workingTreeClean, message: workingTreeClean ? "working tree is clean." : "working tree is not clean or cannot be read.", ...(ownedRemedy ? { remedy: ownedRemedy } : {}) });
  const intent = gitText(root, ["show", "-s", "--format=%(trailers:key=Checkpoint-Intent,valueonly)", "HEAD"], run);
  const intents = intent === null ? [] : intent.split("\n").map((value) => value.trim()).filter(Boolean);
  checks.push({ id: "checkpoint-intent", ok: intents.length === 1 && validCheckpointIntent(intents[0]), message: intents.length === 1 && validCheckpointIntent(intents[0]) ? "committed Checkpoint-Intent is present." : "HEAD needs exactly one bounded Checkpoint-Intent commit trailer." });
  const ready = checks.every((check) => check.ok);
  const gitPushLine = ready
    ? boundedCopySafeCommand({
      executable: "git",
      argv: ["-C", root, "push", remote, `${sourceRef}:${destination}`],
    }).command
    : null;
  if (!ready) {
    return { schema: SCHEMA, root, outcome: "precondition-unmet", lane: "feature-checkpoint", by, checks };
  }
  if (!signatureMode) {
    return { schema: SCHEMA, root, outcome: "checkpoint-ready", lane: "feature-checkpoint", by, checks, gitPushLine };
  }
  const commit = typeof prepareDeps.gitHead === "function" ? prepareDeps.gitHead(root) : gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"], run);
  const tree = typeof prepareDeps.gitTree === "function" ? prepareDeps.gitTree(root) : gitText(root, ["rev-parse", "--verify", "HEAD^{tree}"], run);
  const stateRead = (typeof prepareDeps.readState === "function" ? prepareDeps.readState : readState)(root);
  const state = stateRead?.status === "ok" ? stateRead.state : null;
  const nowVal = typeof prepareDeps.now === "function" ? prepareDeps.now() : now();
  const nowIso = typeof nowVal === "string" ? nowVal : nowVal?.toISOString?.();
  const approval = commit && tree && state
    ? checkCheckpointPushApproval({
      projectDir: root, anchorDir: root, state, candidate: { commit, tree }, remote, destination, now: nowIso,
      ...(prepareDeps.machinePlaneDeps ? { machinePlaneDeps: prepareDeps.machinePlaneDeps } : {}),
    })
    : { ok: false };
  if (approval.ok === true) {
    return { schema: SCHEMA, root, outcome: "checkpoint-ready", lane: "feature-checkpoint", humanApproval: "signature", approvalBound: true, by, checks, gitPushLine };
  }
  const prepare = pushPrepareReport(
    ["--by", by, "--remote", remote, "--destination", destination, "--checkpoint"],
    { dir: root, ...prepareDeps },
    { profile: "feature-checkpoint", sourceRef, foldPendingApprovalWrite: false },
  );
  if (!prepare.ok) {
    return { schema: SCHEMA, root, outcome: "error", lane: "feature-checkpoint", error: { faultCode: "usage-error", message: prepare.error } };
  }
  if (!prepare.report.ready) {
    const failing = prepare.report.checks.filter((check) => !check.ok);
    return { schema: SCHEMA, root, outcome: "precondition-unmet", lane: "feature-checkpoint", by, checks: [...checks.filter((c) => !failing.some((f) => f.id === c.id)), ...failing] };
  }
  return {
    schema: SCHEMA, root, outcome: "signature-required", lane: "feature-checkpoint",
    by, remote, destination, checks,
    ...buildSignatureRequiredFields(prepare),
  };
}

/**
 * A push is intentionally not auto-remediated: individual remedies can require
 * a human signature, a commit, or a project-specific verify command.  The
 * driver nevertheless returns one closed, machine-readable recovery block so
 * a caller need not rediscover blockers one shell invocation at a time.
 */
function checkpointNamespaceHint(root, destination, load = loadManifest) {
  try {
    if (typeof destination !== "string" || destination === "") return null;
    const m = load(root);
    const p = classifyPushDestination({ manifestStatus: m?.status, policy: m?.manifest?.pushDestinationPolicy })?.policy;
    return p?.ok && destination.startsWith(p.namespace) ? `Destination matches checkpointNamespace (${p.namespace}); for an intermediate feature-branch checkpoint push without final close evidence, pass --checkpoint.` : null;
  } catch { return null; }
}

export function buildPreconditionRecovery({ root, by, remote, destination, base, candidate, recordRef, checks, actions = [], load = loadManifest }) {
  const blockers = checks.map(({ id, status, message, remedy }) => ({ id, ...(typeof status === "string" ? { status } : {}), ...(typeof message === "string" ? { message } : {}), ...(typeof remedy === "string" ? { remedy } : {}) }));
  const hint = checkpointNamespaceHint(root, destination, load);
  return {
    schema: RECOVERY_SCHEMA, status: "action-required",
    summary: `Complete every listed remedy, then retry the exact push-init invocation below.${hint ? ` ${hint}` : ""} The driver never executes a remedy or a human signature.`,
    blockers, ...(actions.length === 0 ? {} : { actions }),
    retryAction: {
      kind: "command",
      executable: process.execPath,
      argv: [PUSH_INIT_SCRIPT_PATH, ...buildPushInitArgv({ root, by, remote, destination, base, candidate, recordRef })],
      mutation: false,
      requiresConfirmation: false,
      executionBoundary: "local-process",
      expected: { schema: SCHEMA, outcomes: ["precondition-unmet", "chat-ready", "signature-required", "deliver-verified-candidate", "merged-ready"] },
    },
  };
}

/**
 * N25 / D208: the architecture-map currency guard-push applies to the pushed commit, asked early through the
 * SAME function (`inspectArchitecturePushCurrency`, no second implementation). The pushed commit is HEAD (record
 * commit R), not `--candidate` (substantive commit S): guard-push checks the commit being pushed. A root with no
 * resolvable HEAD has no candidate to inspect, so the check does not apply (the final guard is unchanged and
 * still refuses at push time). It deliberately does not go through the injected `run`, which stands in for the
 * reconciliation subprocess only.
 */
function inspectHeadArchitectureCurrency(root) {
  const head = gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"], spawnSync);
  if (head === null || !/^[0-9a-f]{40,64}$/iu.test(head)) return { ok: true, applicable: false };
  return inspectArchitecturePushCurrency({ projectDir: root, commit: head });
}

/**
 * Runs the one real subprocess step (check-doc-reconciliation.mjs, when present). Never
 * throws: a spawn failure is folded into a typed `ok: false` result, matching
 * onboarding-init.mjs's own `runOnboardingStep()` idiom for the identical reason -- the
 * caller reports it rather than crashing on it.
 */
function runReconciliationStep({ argv, run }) {
  const result = run("node", argv, { encoding: "utf8", shell: false, maxBuffer: 8 * 1024 * 1024 });
  const exitCode = typeof result?.status === "number" ? result.status : null;
  if (exitCode === null) {
    return { ok: false, exitCode: result?.status ?? null, stdout: "", stderr: String(result?.error?.message ?? "") };
  }
  return {
    ok: isSuccessfulSpawn(result),
    exitCode,
    stdout: String(result?.stdout ?? "").slice(0, 4000),
    stderr: String(result?.stderr ?? "").slice(0, 4000),
  };
}

/**
 * Exported for the same reason buildPushInitArgv() is: a real emitted argv for guard-admission
 * tests. `candidate` is required by the caller (drivePushInit enforces this before calling
 * here -- see the "candidate-required" precondition below); `recordRef` is optional and, when
 * omitted, is left unset so check-doc-reconciliation.mjs's OWN default (HEAD) applies rather
 * than this driver inventing or repeating that default itself.
 */
export function buildReconciliationArgv({ scriptPath, base, candidate, root, recordRef = null }) {
  const argv = [scriptPath, "--base", base, "--candidate", candidate, "--root", root];
  if (recordRef !== null) argv.push("--record-ref", recordRef);
  return argv;
}

const OID_TEXT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/** The calibrated handover file(s) (calibration `handover`: a path or a list of paths); the documented default when unreadable. */
function calibratedHandoverPaths(root) {
  const defaults = ["docs/state.md"];
  try {
    const artifact = resolveAuthorityArtifactPath("calibration", { rootDir: root });
    if (!artifact?.exists) return defaults;
    const declared = JSON.parse(readFileSync(artifact.path, "utf8"))?.handover;
    const paths = (Array.isArray(declared) ? declared : [declared])
      .filter((path) => typeof path === "string" && path !== "" && !isAbsolute(path) && !path.split(/[\\/]/u).includes(".."))
      .map((path) => path.replaceAll("\\", "/").replace(/^\.\//u, ""));
    return paths.length > 0 ? paths : defaults;
  } catch { return defaults; }
}

/**
 * Does the push approval name THIS commit at THIS destination? Read exactly the way the generated pre-push hook reads it
 * (the tracked state record, with the private approval store laid over it), so an offer made here is a push the gates admit.
 * C70 X (T1 S2): deliberately the exact-commit rule only. A merged approval (one signature over the accepted candidate) admits exactly its recorded delivery tip, so a verified commit
 * that differs from HEAD can never be admitted by it, and the verified commit that equals the tip is HEAD (no delivery branch). The merged HEAD is decided in push-prepare.mjs.
 */
function approvalBoundTo(root, commit, remote, destination) {
  try {
    const authority = resolveProjectAuthorityPaths({ rootDir: root });
    const stateRelPath = authority.status === "ready"
      ? authority.state
      : (existsSync(join(root, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);
    const state = withPushApprovalForDestination(JSON.parse(readFileSync(join(root, stateRelPath), "utf8")), root, remote, destination);
    const approval = state?.pushApproval?.lastApproved;
    return approval?.forCommit === commit && approval?.destination === destination
      && (approval?.remote === undefined || approval?.remote === remote);
  } catch { return false; }
}

/**
 * N27b / D206: HEAD is ahead of the verified candidate only by delivery-tail commits (the calibrated handover file, the
 * export of a consumed Critic review), so the verified commit itself is still deliverable. Eligible only when ALL hold:
 * the commit named by evidence/verify-latest.json (green) is an ancestor of HEAD; the push approval names that exact
 * commit and destination; every commit between is classified by `classifyVerifiedDeliveryTail` (the shared
 * `criticExportOnlyCommit` classification, no second classifier); and the verified commit is not already on the remote's
 * destination branch (the remote-tracking ref says so) -- once delivered, the later commits keep their own route and this
 * is not offered again. Anything else is `{ eligible: false, reason }` and keeps today's refusal. Never throws, never mutates.
 */
export function assessVerifiedCandidateDelivery({ root, remote, destination, readReceipt, run = spawnSync } = {}) {
  const no = (reason, offending = null) => ({ eligible: false, reason, ...(offending === null ? {} : { offending }) });
  try {
    const head = gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"], run);
    if (head === null || !OID_TEXT.test(head)) return no("head-unresolved");
    let evidence;
    try { evidence = JSON.parse(readFileSync(join(resolveEvidenceProjectDir(root), VERIFY_EVIDENCE_DEFAULT_PATH), "utf8")); } catch { return no("verify-evidence-unreadable"); }
    const verified = evidence?.commit;
    if (evidence?.exitCode !== 0 || typeof verified !== "string" || !OID_TEXT.test(verified) || verified === head) return no("verify-evidence-not-a-delivery-candidate");
    if (!approvalBoundTo(root, verified, remote, destination)) return no("approval-not-bound-to-the-verified-commit");
    const branch = typeof destination === "string" && destination.startsWith("refs/heads/") ? destination.slice("refs/heads/".length) : null;
    if (branch === null) return no("destination-is-not-a-branch");
    const onRemote = run("git", ["-C", root, "merge-base", "--is-ancestor", verified, `refs/remotes/${remote}/${branch}`], { encoding: "utf8", timeout: 5000 });
    if (onRemote?.status === 0) return no("verified-commit-already-delivered");
    const tail = classifyVerifiedDeliveryTail({
      repoRoot: root, verifiedCommit: verified, headCommit: head, handoverPaths: calibratedHandoverPaths(root),
      ...(readReceipt === undefined ? {} : { readReceipt }),
    });
    if (!tail.ok) return no(`not-delivery-tail:${tail.reason}`, tail.offending);
    return { eligible: true, verifiedCommit: verified, headCommit: head, approvalBound: true, laterCommits: tail.commits.map((entry) => ({ ...entry })) };
  } catch { return no("assessment-unavailable"); }
}

/**
 * D212 (N33 D): which Critic-required dispatch records are still without covering Critic evidence, asked through the SAME shared
 * evaluation the feature close uses (check-critic-skip-coverage.mjs, reached via dispatch-record-write.mjs), so a consumer learns it
 * here and not first at the close. The records asked about are those this push would carry: `--base`..HEAD when a base was given,
 * else the local commits not yet on the destination branch's remote-tracking ref, else (no tracking ref, no HEAD) every record.
 * It deliberately does not go through the injected `run`, which stands in for the reconciliation subprocess only.
 */
function inspectPushCriticCoverage({ root, base, remote, destination }) {
  const head = gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"], spawnSync);
  if (head === null || !OID_TEXT.test(head)) return listUncoveredCriticRecords({ root });
  let from = base;
  if (from === null && typeof destination === "string" && destination.startsWith("refs/heads/")) {
    const tracked = gitText(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${destination.slice("refs/heads/".length)}^{commit}`], spawnSync);
    from = tracked !== null && OID_TEXT.test(tracked) ? tracked : null;
  }
  return listUncoveredCriticRecords({ root, range: { base: from, head } });
}

/**
 * The driver. The sequence itself is `drivePushInitCore`; this wrapper adds the early Critic-coverage notice to its result as one
 * additive, advisory field (`criticCoverageAdvisory`, absent when nothing is uncovered). It is not a step, not a check and not a
 * blocker: the outcome, the exit status and the recovery block are those of the core, and the close gate stays the only refusing gate.
 * `inspectCriticCoverage` is the injection seam (default: the real inspection above).
 */
/**
 * C28-ONBOARDING-QUESTIONS (PO decision 2026-11-10): the transport of the push (which SSH key, or the credential helper) is asked ONCE, here at the first push
 * setup, and remembered in the machine-local file (lib/machine-plane.mjs `pushTransport`), never in a tracked file; every later push-init reads it back. Advice only:
 * it moves neither the outcome nor the checks. A name or path is stored, never a key's content; a refused answer writes nothing.
 */
function resolveTransportKeyPath(reference, root, home = homedir()) {
  if (typeof reference !== "string" || reference === "") return null;
  if (reference === "~") return home;
  if (reference.startsWith("~/") || (process.platform === "win32" && reference.startsWith("~\\"))) return join(home, reference.slice(2));
  return isAbsolute(reference) ? reference : resolve(root, reference);
}

function inspectSecurityRemoteCheck(root, remote, prepareDeps = {}) {
  const manifestResult = (prepareDeps.loadManifest ?? loadManifest)(root);
  const securityGate = manifestResult?.status === "ok" ? gateConfig(manifestResult.manifest, "security") : null;
  if (!securityGate || securityGate.mode === "off") return null;
  const evidenceDir = resolveEvidenceProjectDir(root);
  let data;
  try { data = JSON.parse((prepareDeps.readFile ?? readFileSync)(join(evidenceDir, "evidence/security-latest.json"), "utf8")); } catch { return null; }
  if (data?.schema !== "pipeline.security-evidence.v1") return null;
  const scanScript = fileURLToPath(new URL("./security-scan.mjs", import.meta.url));
  const remedy = `Run node ${JSON.stringify(scanScript)} --root ${JSON.stringify(root)} --remote ${remote} once HEAD is final, then re-run push-init.`;
  if (data.candidate?.destination === "local-only") {
    return { id: "security-evidence-remote", ok: false, status: "security-local-only", message: `evidence/security-latest.json was produced for a local-only repository without --remote and will be refused by guard-push for remote "${remote}".`, remedy };
  }
  const identity = (prepareDeps.resolveSecurityRemoteIdentity ?? resolveSecurityRemoteIdentity)(evidenceDir, remote);
  if (!identity.ok) {
    return { id: "security-evidence-remote", ok: false, status: "security-remote-unavailable", message: `evidence/security-latest.json: push remote "${remote}" identity is unavailable or ambiguous.`, remedy };
  }
  if (data.candidate?.repositorySha256 !== identity.repositorySha256) {
    return { id: "security-evidence-remote", ok: false, status: "security-remote-mismatch", message: `evidence/security-latest.json candidate repository identity does not match push remote "${remote}".`, remedy };
  }
  return null;
}

/** C73 G2 (CX11): `gh auth status` read as an exit status only (its text names the account and is never read), bounded to 5 s; any fault, a missing gh included, is "not known to work". `transportDeps.ghAuthStatus` injects it. */
function ghCredentialHelperWorks(transportDeps) {
  try {
    const probe = typeof transportDeps?.ghAuthStatus === "function" ? transportDeps.ghAuthStatus : () => spawnSync("gh", ["auth", "status"], { encoding: "utf8", timeout: 5000, shell: false, stdio: ["ignore", "ignore", "ignore"] });
    return probe()?.status === 0;
  } catch { return false; }
}

function pushTransportField({ root, by, remote, destination, base, candidate, recordRef, transport, transportDeps }) {
  if (transport !== null && transport !== undefined) {
    if (transport.kind === "ssh-key" && typeof transport.reference === "string" && transport.reference !== "") {
      const home = typeof transportDeps?.homedirFn === "function" ? transportDeps.homedirFn() : homedir();
      const keyPath = resolveTransportKeyPath(transport.reference, root, home);
      if (!keyPath || !(transportDeps?.exists ?? existsSync)(keyPath)) {
        return { status: "refused", remote, code: "PUSH-TRANSPORT-KEY-MISSING", reference: transport.reference, message: `the --transport-reference SSH key path "${transport.reference}" does not exist (checked by existsSync only, never read); pass an existing private key file path or configured-default` };
      }
    }
    try { recordPushTransport(remote, transport, transportDeps); } catch { return { status: "refused", remote, code: "PUSH-TRANSPORT-REFUSED" }; }
    return { status: "recorded-now", remote, kind: transport.kind, reference: transport.reference };
  }
  const recorded = readPushTransport(remote, transportDeps);
  if (recorded !== null) return { status: "recorded", remote, kind: recorded.kind, reference: recorded.reference };
  // C73 G2 (CX11): a Codex run met a failing SSH key where HTTPS through the GitHub CLI's credential helper worked. One read-only probe decides which transport the question leads with.
  const working = ghCredentialHelperWorks(transportDeps);
  const ask = `Ask the PO once, now, before the first push is prepared, how a push to "${remote}" reaches the remote: the SSH key it should use (the PO names it), the Git credential helper, or the configured default when the default route already works. The answer is remembered in this machine's own Pipeline file, never in a tracked file, and read by every later push. Never list a key directory or guess key names; a name the PO gives is stored, a key's content never is.`;
  return {
    status: "unasked", remote,
    ...(working ? { workingTransport: { kind: "credential-helper", reference: "gh" } } : {}),
    question: working
      ? `The GitHub CLI is signed in on this machine (\`gh auth status\` exited 0), so the Git credential helper \`gh\` is the transport that is known to work here: offer it first (--transport-kind credential-helper --transport-reference gh), then the SSH key or the configured default. ${ask}`
      : ask,
    applyAction: {
      kind: "command", executable: process.execPath,
      argv: [PUSH_INIT_SCRIPT_PATH, ...buildPushInitArgv({ root, by, remote, destination, base, candidate, recordRef }), "--transport-kind", "<ssh-key|credential-helper|configured-default>", "--transport-reference", "<key path or helper name; drop this pair's reference for configured-default>"],
      mutation: true, requiresConfirmation: false, executionBoundary: "local-process",
    },
  };
}

/**
 * C75 M2 (R-20): where the recorded transport is an SSH key, every push line this result prints names that identity as ONE exact form
 * (`git -c core.sshCommand="ssh -i <recorded key path> -o IdentitiesOnly=yes" ...`, derived in lib/git-cmd-core.mjs and compared byte for byte by guard-push).
 * Advice only: no outcome, check or recovery moves. A key path the form cannot carry keeps today's line and says why in `pushIdentity`; any other transport, or none, adds nothing.
 */
function withNamedPushIdentity(result, transportField, { root, remote, destination, transportDeps }) {
  if (transportField?.kind !== "ssh-key" || !["recorded", "recorded-now"].includes(transportField.status)) return result;
  const holders = [result, result.followOn].filter((holder) => holder && typeof holder.gitPushLine === "string");
  const action = Array.isArray(result.pushAction?.argv) ? result.pushAction : null;
  if (holders.length === 0 && action === null) return result;
  const home = typeof transportDeps?.homedirFn === "function" ? transportDeps.homedirFn() : homedir();
  const sshCommand = sshIdentityCommand(resolveRecordedKeyPath(transportField.reference, root, home));
  const option = sshCommand === null ? null : ["-c", `core.sshCommand=${sshCommand}`];
  // The lines are rebuilt from the argv push-prepare renders them from (`git push <remote> HEAD:<destination>`), and only when the line to replace is exactly that rendering: any other shape keeps today's line.
  const render = (argv) => renderHumanCopySafeCommand({ label: "agent push", executable: "git", argv }).text;
  const plainHead = ["push", remote, `HEAD:${destination}`];
  const known = option !== null && (action !== null
    ? result.gitPushLine === boundedCopySafeCommand({ executable: action.executable, argv: action.argv }).command
    : holders.every((holder) => holder.gitPushLine === render(plainHead)));
  if (!known) {
    return { ...result, pushIdentity: { status: "no-named-form", remote: transportField.remote, repair: "the recorded key path cannot be named in the push line (it needs an absolute path of letters, digits and . _ - / @ + only, with no space or quote) or the push line has an unexpected shape: push with the configured route (git remote get-url, ssh -G <host>), or record a key at such a path with push-init --transport-kind ssh-key --transport-reference <path>." } };
  }
  const rewritten = { ...result };
  if (action !== null) {
    const argv = [...option, ...action.argv];
    rewritten.pushAction = { ...action, argv };
    rewritten.gitPushLine = boundedCopySafeCommand({ executable: action.executable, argv }).command;
  } else {
    if (typeof result.gitPushLine === "string") rewritten.gitPushLine = render([...option, ...plainHead]);
    if (typeof result.followOn?.gitPushLine === "string") rewritten.followOn = { ...result.followOn, gitPushLine: render([...option, ...plainHead]) };
  }
  return { ...rewritten, pushIdentity: { status: "named", form: "git -c core.sshCommand", sshCommand, remote: transportField.remote } };
}

/**
 * C75 M2 (R-20): the push line and its readback are ONE step. A ready result also prints the command that, right after the push, checks the target (the effective push URL still resolves
 * to the destination identity this push was prepared for) and the readback (the remote ref equals the pushed candidate) and prints one typed result with its repair
 * (scripts/publication-readback.mjs record). The identity digest is omitted where it cannot be derived (no repository, no unambiguous push URL); the candidate is named only for a delivery
 * of a verified commit that is not HEAD. Advice only: nothing here moves an outcome or a check, and nothing here pushes.
 */
const READY_PUSH_OUTCOMES = Object.freeze(["chat-ready", "signature-required", "merged-ready", "deliver-verified-candidate"]);
// C75 AJ: an independent evidence store (an absolute directory outside the repository, resolved by resolveAuditStore: the caller's `auditStore` option, the machine-plane `auditStore`, or the PIPELINE_AUDIT_STORE environment variable) is appended as --audit-store, so the readback also exports and reads back the run audit manifest.
const usableAuditStore = (store, root) => typeof store === "string" && /^(?:\/|[A-Za-z]:[\\/])/u.test(store) && !/[\u0000-\u001f\u007f]/u.test(store) && store !== root && !store.startsWith(`${root}/`) && !store.startsWith(`${root}\\`);
function withReadbackStep(result, { root, remote, destination, resolveIdentity, auditStore = null }) {
  if (!READY_PUSH_OUTCOMES.includes(result.outcome)) return result;
  let identity = null;
  try { identity = resolveIdentity(root, remote); } catch { identity = null; }
  const argv = [fileURLToPath(new URL("./publication-readback.mjs", import.meta.url)), "record", "--root", root, "--remote", remote, "--destination", destination,
    ...(result.outcome === "deliver-verified-candidate" && typeof result.verifiedCommit === "string" ? ["--candidate", result.verifiedCommit] : []),
    ...(identity?.ok === true && typeof identity.repositorySha256 === "string" ? ["--target-sha256", identity.repositorySha256] : []),
    ...(usableAuditStore(auditStore, root) ? ["--audit-store", auditStore] : [])];
  return { ...result, readback: { executable: "node", argv, why: "run right after the push, in the same step: it checks the target and that the remote ref equals the pushed candidate and prints one typed result; a failure names its repair and exits 1 (never a silent success)." } };
}

export function drivePushInit(options = {}) {
  const { inspectCriticCoverage = inspectPushCriticCoverage, transport = null, transportDeps = {}, ...rest } = options;
  const core = drivePushInitCore(rest);
  if (rest.checkpoint === true || typeof core?.root !== "string" || core.outcome === "usage-error") return core;
  const transportField = pushTransportField({ root: core.root, by: rest.by, remote: rest.remote, destination: rest.destination, base: rest.base ?? null, candidate: rest.candidate ?? null, recordRef: rest.recordRef ?? null, transport, transportDeps });
  let result = withReadbackStep(withNamedPushIdentity({ ...core, transport: transportField }, transportField, { root: core.root, remote: rest.remote, destination: rest.destination, transportDeps }),
    { root: core.root, remote: rest.remote, destination: rest.destination, resolveIdentity: rest.prepareDeps?.resolveSecurityRemoteIdentity ?? resolveSecurityRemoteIdentity, auditStore: resolveAuditStore({ flag: rest.auditStore, dependencies: rest.machinePlaneDeps ?? {} }).store });
  if (transportField.code === "PUSH-TRANSPORT-KEY-MISSING") {
    const keyCheck = { id: "push-transport-key", ok: false, status: "PUSH-TRANSPORT-KEY-MISSING", message: transportField.message, remedy: "pass an existing private key path to --transport-reference, or --transport-kind configured-default" };
    result = { schema: SCHEMA, root: core.root, outcome: "precondition-unmet", steps: core.steps ?? [], checks: [...(core.checks ?? []), keyCheck], transport: transportField };
  }
  let listing;
  try { listing = inspectCriticCoverage({ root: result.root, base: rest.base ?? null, remote: rest.remote, destination: rest.destination }); }
  catch (error) { listing = { records: [], totalCount: 0, unavailable: `the Critic coverage evaluation could not run (${String(error?.message ?? error).split("\n")[0].slice(0, 200)})` }; }
  const advisory = criticCoverageAdvisory(listing);
  return advisory === null ? result : { ...result, criticCoverageAdvisory: advisory };
}

/**
 * The driver loop itself. Three injection seams -- `run` (spawnSync-shaped, for the one
 * real subprocess step), `inspectArchitectureCurrency` (the early guard-push architecture
 * map currency check, N25), `assessPushGateSatisfiability`/`satisfiabilityDeps` and
 * `pushPrepareReport`/`prepareDeps` (both default to the REAL imported functions) -- so
 * tests can exercise every precondition-failure shape without a genuine git working tree
 * carrying real evidence files, PO approval directories and trust anchors, mirroring
 * push-prepare.test.mjs's own `readyDeps()` idiom. `exists` is injectable for the same
 * reason `deps.exists` is threaded through push-prepare.mjs itself.
 */
function drivePushInitCore({
  rootDir, by, remote, destination, base = null, candidate = null, recordRef = null, checkpoint = false, prMerge = false, prBase = null, mergeMethod = null, deleteRemoteBranch = null,
  run = spawnSync,
  exists = existsSync,
  assessPushGateSatisfiability = realAssessPushGateSatisfiability,
  satisfiabilityDeps = {},
  pushPrepareReport = realPushPrepareReport,
  prepareDeps = {},
  assessPushHookBackstop = realAssessPushHookBackstop,
  inspectArchitectureCurrency = inspectHeadArchitectureCurrency,
  assessVerifiedCandidateDelivery: assessDelivery = assessVerifiedCandidateDelivery,
  readCriticReceipt,
} = {}) {
  const root = resolve(rootDir);
  for (const [name, value] of [["by", by], ["remote", remote], ["destination", destination]]) {
    if (typeof value !== "string" || value === "") {
      return { schema: SCHEMA, root, outcome: "usage-error", message: `${name} is required and must be a non-empty string` };
    }
  }
  if (checkpoint) return driveCheckpointPushInit({ rootDir: root, by, remote, destination, run, prepareDeps, pushPrepareReport });

  const steps = [];
  const failedChecks = [];

  // Layer 0: a manifest that declares a blocking push gate must have the
  // corresponding git-layer backstop. This deliberately precedes human
  // approval preparation: chat/signature approval cannot compensate for an
  // unbacked boundary that scripts and direct git can bypass.
  const hookBackstop = assessPushHookBackstop(root);
  if (hookBackstop.blocking) steps.push({ id: "push-hook-backstop", inProcess: true, ok: hookBackstop.backed });
  if (hookBackstop.blocking && !hookBackstop.backed) {
    const check = { id: "push-hook-backstop", ok: false, status: hookBackstop.code, message: hookBackstop.message, remedy: hookBackstop.remedy, hook: hookBackstop.hook };
    return {
      schema: SCHEMA, root, outcome: "precondition-unmet", steps, checks: [check],
      recovery: buildPreconditionRecovery({ root, by, remote, destination, base, candidate, recordRef, checks: [check] }),
    };
  }

  // Layer 1b -- conditional, see header comment "WHY LAYER 1b IS CONDITIONAL".
  const reconciliationScriptPath = join(root, RECONCILIATION_SCRIPT_RELATIVE_PATH);
  let reconciliationCheck;
  if (!exists(reconciliationScriptPath)) {
    reconciliationCheck = {
      id: "doc-reconciliation", ok: true, status: "not-applicable",
      message: `${RECONCILIATION_SCRIPT_RELATIVE_PATH} is not present in this project; layer 1b does not apply here.`,
    };
  } else if (base === null) {
    reconciliationCheck = {
      id: "doc-reconciliation", ok: false, status: "base-required",
      message: `${RECONCILIATION_SCRIPT_RELATIVE_PATH} is present, but --base was not supplied. check-doc-reconciliation.mjs declares no default range by design.`,
      remedy: "re-run with --base <ref> naming the range this candidate must be reconciled against",
    };
  } else if (candidate === null) {
    reconciliationCheck = {
      id: "doc-reconciliation", ok: false, status: "candidate-required",
      message: `${RECONCILIATION_SCRIPT_RELATIVE_PATH} is present, but --candidate was not supplied. check-doc-reconciliation.mjs declares no default range by design, and this driver no longer invents "HEAD" for it -- a reconciliation record naming candidate X cannot live inside X's own tree.`,
      remedy: "re-run with --candidate <ref> naming the substantive commit being reconciled (its own doc-reconciliation.md record must live at a LATER commit, named via --record-ref, which defaults to HEAD)",
    };
  } else {
    const argv = buildReconciliationArgv({ scriptPath: reconciliationScriptPath, base, candidate, root, recordRef });
    const stepResult = runReconciliationStep({ argv, run });
    steps.push({ id: "doc-reconciliation", executable: "node", argv, exitCode: stepResult.exitCode, ok: stepResult.ok });
    reconciliationCheck = stepResult.ok
      ? { id: "doc-reconciliation", ok: true, status: "reconciled", message: stepResult.stdout.trim() || "doc reconciliation check passed." }
      : {
        id: "doc-reconciliation", ok: false, status: "unreconciled",
        message: [stepResult.stderr.trim(), stepResult.stdout.trim()].filter((value) => value !== "").join("\n")
          || "check-doc-reconciliation.mjs exited non-zero with no output.",
        remedy: "resolve each finding named above (amend the ADR or record it as checked in docs/doc-reconciliation.md), then retry",
      };
  }
  if (!reconciliationCheck.ok) failedChecks.push(reconciliationCheck);

  // Layer 2 (cheap preflight) -- push-gate-satisfiability.mjs, in-process.
  const satisfiability = assessPushGateSatisfiability(["--root", root], satisfiabilityDeps);
  steps.push({ id: "push-gate-satisfiability", inProcess: true, ok: satisfiability.ok });
  if (!satisfiability.ok) {
    return { schema: SCHEMA, root, outcome: "error", steps, error: { faultCode: "usage-error", message: satisfiability.error } };
  }
  // The satisfiability report deliberately treats a baseline-only contract as
  // usable for implementation, but a normal push driver must still surface the
  // sanctioned late recovery before its verify-evidence blocker becomes an
  // opaque release failure. The exported state helper validates lifecycle and
  // both twins itself; null means there is no safe command to advertise.
  const lateVerifyRecovery = buildLateVerifyRecoveryAction(root);
  const recoveryActions = lateVerifyRecovery === null ? [] : [lateVerifyRecovery];
  if (!satisfiability.report.satisfiable) {
    failedChecks.push(...satisfiability.report.checks.filter((check) => !check.ok));
  }

  // Reconciliation validates substantive commit S by reading its record from later commit
  // R. push-prepare validates R (normally HEAD). A red reconciliation therefore cannot be
  // aggregated with push-prepare without presenting failures from two different commits as
  // one candidate-bound report. The cheap satisfiability checks above are policy-shaped and
  // safe to aggregate; stop here before the R-bound report.
  if (!reconciliationCheck.ok) {
    return {
      schema: SCHEMA, root, outcome: "precondition-unmet", steps, checks: failedChecks,
      recovery: buildPreconditionRecovery({ root, by, remote, destination, base, candidate, recordRef, checks: failedChecks, actions: recoveryActions }),
    };
  }

  // Delivery of the verified candidate (N27b / D206). The ONLY failed check so far is Verify evidence bound to an earlier commit
  // than HEAD, and HEAD is ahead of that verified commit by delivery-tail commits only (the calibrated handover, the export of
  // a consumed Critic review): the verified commit itself is still deliverable under its own evidence and approval, so name that
  // exact push instead of refusing. The later commits are NOT covered by it and keep their own route. Any other failed check,
  // any other commit in between, an approval not bound to the verified commit, or a verified commit already on the remote keeps
  // today's refusal below. The driver still executes nothing: the push is a command for the caller to run, and the gates judge it.
  if (failedChecks.length === 1 && failedChecks[0].id === "verify-evidence-bound" && failedChecks[0].status === "stale-commit") {
    const delivery = assessDelivery({ root, remote, destination, ...(readCriticReceipt === undefined ? {} : { readReceipt: readCriticReceipt }) });
    if (delivery?.eligible === true) {
      steps.push({ id: "verified-candidate-delivery", inProcess: true, ok: true });
      const pushAction = { executable: "git", argv: ["-C", root, "push", remote, `${delivery.verifiedCommit}:${destination}`] };
      return {
        schema: SCHEMA, root, by, remote, destination, base, outcome: "deliver-verified-candidate", steps,
        verifiedCommit: delivery.verifiedCommit, headCommit: delivery.headCommit, approvalBound: delivery.approvalBound === true,
        laterCommits: delivery.laterCommits,
        laterCommitsRoute: "The later commits (the handover and Critic-export commits listed above) are not delivered by this push and are not "
          + "covered by its approval; they keep their own route: Verify evidence and a push approval bound to the new HEAD, then push-init again.",
        pushAction,
        gitPushLine: boundedCopySafeCommand({ executable: pushAction.executable, argv: pushAction.argv }).command,
      };
    }
  }

  // Architecture map currency (N25 / D208) -- the check guard-push applies to the pushed commit, run here through
  // the same function so a stale map is a failed check with a remedy BEFORE approval preparation, not a refusal
  // after Critic, Verify, residual acceptance and the signature. It is HEAD-bound like push-prepare, hence it
  // joins the R-bound checks after the S-bound reconciliation early return. A failed check also keeps
  // `foldPendingApprovalWrite` off below, so preparation cannot commit onto a candidate that must be rebuilt.
  // A never-adopted repository adds neither a check nor a step. Only the STALE verdict is a failed check here:
  // a structurally unverifiable map (`ok: false`, e.g. a scaffold map with no concept yet) stays the final
  // guard's refusal exactly as before, because an early refusal for it would change what existing greenfield
  // preparation reports (the D208 decision names the stale map, not the unverifiable one).
  const architectureCurrency = inspectArchitectureCurrency(root);
  if (architectureCurrency?.ok === true && architectureCurrency.applicable !== false) {
    const stale = architectureCurrency.stale === true;
    steps.push({ id: "architecture-map-currency", inProcess: true, ok: !stale });
    if (stale) {
      const refusal = describeArchitectureCurrencyRefusal(architectureCurrency);
      failedChecks.push({
        id: "architecture-map-currency", ok: false, status: "architecture-map-stale",
        message: refusal.reason, remedy: refusal.remedy, staleContracts: refusal.staleContracts,
      });
    }
  }

  // Layer 2 (full report) -- push-prepare.mjs, in-process.
  const prepareArgv = ["--by", by, "--remote", remote, "--destination", destination, ...buildPrMergePrepareFlags({ prMerge, prBase, mergeMethod, deleteRemoteBranch })];
  const prepareOptions = failedChecks.length > 0 ? { foldPendingApprovalWrite: false } : {};
  const prepare = pushPrepareReport(prepareArgv, { dir: root, ...prepareDeps }, prepareOptions);
  steps.push({ id: "push-prepare", inProcess: true, ok: prepare.ok });
  if (!prepare.ok) {
    return { schema: SCHEMA, root, outcome: "error", steps, error: { faultCode: "usage-error", message: prepare.error } };
  }
  if (!prepare.report.ready) failedChecks.push(...prepare.report.checks.filter((check) => !check.ok));
  const remoteSecurityCheck = inspectSecurityRemoteCheck(root, remote, prepareDeps);
  if (remoteSecurityCheck !== null) failedChecks.push(remoteSecurityCheck);
  // Candidate 22 (CGR-19, CGF-19): the prepare report's named notices (a repository mode that does not match the push target, an unchanged
  // threat-model template) reach the result as advice; they move neither the outcome nor the checks.
  const noticeFields = Array.isArray(prepare.report.notices) && prepare.report.notices.length > 0 ? { notices: prepare.report.notices } : {};

  if (failedChecks.length > 0) {
    return {
      schema: SCHEMA, root, outcome: "precondition-unmet", steps, checks: failedChecks, ...noticeFields,
      recovery: buildPreconditionRecovery({ root, by, remote, destination, base, candidate, recordRef, checks: failedChecks, actions: recoveryActions }),
    };
  }

  // push-prepare already resolved the effective approval posture. A ready chat
  // report has no authorize-critical command: global chat is terminal-free and
  // legacy push-local chat retains its attended in-session confirmation. Carry
  // the mode through so the driver cannot relabel either valid result as a
  // signature ceremony with empty signature lines.
  if (["chat", "chat-attributed-unattested"].includes(prepare.report.humanApproval)) {
    return {
      schema: SCHEMA, root, by, remote, destination, base,
      outcome: "chat-ready", humanApproval: prepare.report.humanApproval, steps, ...noticeFields,
      approvePushLines: prepare.lines.approvePush,
      gitPushLine: prepare.lines.gitPush,
      ...prMergeResultFields(prepare),
    };
  }

  // C70 X (T1 S2): the recorded approval of the one closing signature (taken at the acceptance stop over the accepted candidate) already admits this HEAD: push-prepare decided it
  // through the shared authorizeRecordedPush, so there is no second signature to present. The push itself is still judged by the guard and the pre-push hook.
  if (prepare.report.mergedFollowUp !== undefined) {
    return {
      schema: SCHEMA, root, by, remote, destination, base,
      outcome: "merged-ready", steps, ...noticeFields,
      mergedFollowUp: prepare.report.mergedFollowUp,
      gitPushLine: prepare.lines.gitPush,
    };
  }

  // Every precondition is green. Present the signature command; never execute it -- see the
  // header comment "THE SIGNATURE BOUNDARY". `executedByDriver: false` is not merely a label:
  // there is no code path above this line, or below it, that spawns or imports
  // po-human-approval.mjs.
  archiveStaleCriticalPushMirrors({ root, proofPath: prepare.report.awaitSignature?.proofPath, subjectSha256: prepare.report.subjectSha256 });
  return {
    schema: SCHEMA, root, by, remote, destination, base, outcome: "signature-required", steps, ...noticeFields,
    ...buildSignatureRequiredFields(prepare),
  };
}

function buildSignatureRequiredFields(prepare) {
  return {
    // C72 W2-E (B10): waiting for the PO's signature is this step's expected state, never a failure; the process exit stays 0.
    status: "awaiting-signature",
    subjectSha256: prepare.report.subjectSha256,
    ...(prepare.report.prMerge ? { prMerge: prepare.report.prMerge } : {}),
    // CGF-07/22: a Codex and a Claude run each spent turn after turn re-checking a signature only the human can produce.
    // Claude greenfield report: the design step sees its own signature arrive, the push made the PO paste the output back. The same bounded wait, when the proof lands where it can be watched.
    ...(prepare.report.awaitSignature ? { awaitSignature: prepare.report.awaitSignature } : {}),
    humanGate: `Hand the signature command to the human once.${prepare.report.awaitSignature ? ` ${pushPrepareWaitGuidance({ mode: prepare.report.awaitSignature.signatureWaitMode, proofPath: prepare.report.awaitSignature.proofPath, subjectSha256: prepare.report.subjectSha256 }).hint}` : " Then end the turn."} Nothing changes until the human answers: do not re-run this driver, poll the proof by hand or repeat the request. An automatic continuation gets one line saying the push waits for the signature. Commit nothing meanwhile, a new commit voids the prepared approval.`,
    signatureCommand: {
      executedByDriver: false,
      ...(prepare.report.signaturePurpose ? { purpose: prepare.report.signaturePurpose } : {}),
      note: "Run this at the PO's own attended terminal. This driver never executes it and cannot -- "
        + "see this file's header comment and its own test suite for the guard-level backstop.",
      lines: prepare.lines.authorize,
    },
    followOn: {
      executedByDriver: false,
      note: "Informational only, for a LATER, separate invocation after the signature above has been "
        + "produced and consumed. This driver stops at the signature and does not run either of these.",
      approvePushLines: prepare.lines.approvePush,
      gitPushLine: prepare.lines.gitPush,
      ...(prepare.lines.prMergeFollowOn ? { prMergeFollowOn: prepare.lines.prMergeFollowOn } : {}),
    },
  };
}

export const PUSH_INIT_DETAILS_PATH = "scratch/push-init-details.json";
export const PUSH_INIT_STDOUT_THRESHOLD_BYTES = 4096;

/**
 * GF16-10 (ADR-0128 D3): when stdout JSON exceeds `thresholdBytes` and `--full-output` is unset, write the full
 * payload to `scratch/push-init-details.json` and print a compact summary preserving `status`, `code`, `ready`,
 * signing commands, and `nextAction`.
 */
export function formatPushInitStdout(payload, { root, ready, fullOutput = false, thresholdBytes = PUSH_INIT_STDOUT_THRESHOLD_BYTES } = {}) {
  if (fullOutput || payload === null || typeof payload !== "object") return payload;
  const fullJson = JSON.stringify(payload, null, 2);
  if (Buffer.byteLength(fullJson, "utf8") <= thresholdBytes) return payload;
  if (typeof root !== "string" || root === "") return payload;
  try {
    const target = resolve(root, PUSH_INIT_DETAILS_PATH);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${fullJson}\n`, "utf8");
  } catch {
    return payload;
  }
  const compact = {
    schema: payload.schema,
    ...(payload.root === undefined ? {} : { root: payload.root }),
    ...(payload.outcome === undefined ? {} : { outcome: payload.outcome }),
    ready: ready === true,
    ...(payload.status === undefined ? {} : { status: payload.status }),
    ...(payload.code === undefined ? {} : { code: payload.code }),
    ...(payload.nextAction === undefined ? {} : { nextAction: payload.nextAction }),
  };
  for (const key of ["by", "remote", "destination", "humanApproval", "subjectSha256", "prMerge", "prMergeFollowOn", "awaitSignature", "signatureCommand", "humanGate", "gitPushLine", "approvePushLines", "pushAction", "mergedFollowUp", "verifiedCommit", "headCommit", "followOn", "readback", "error", "criticCoverageAdvisory", "notices", "runbook"]) {
    if (payload[key] !== undefined) compact[key] = payload[key];
  }
  if (Array.isArray(payload.checks)) {
    const failed = payload.checks.filter((check) => check && check.ok === false);
    if (failed.length > 0) compact.checks = failed;
  }
  if (payload.recovery !== undefined) compact.recovery = payload.recovery;
  compact.detailsPath = PUSH_INIT_DETAILS_PATH;
  return compact;
}

function readPublicationReadbackFallbackTarget(root) {
  try {
    const common = resolveCriticalApprovalCommonDir(root);
    if (common === null) return null;
    const file = join(common, "agent-pipeline", "publication-readback", "records.jsonl");
    if (!existsSync(file)) return null;
    let lastDigest = null;
    let latest = null;
    for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
      const record = JSON.parse(line);
      if (record?.schema !== "pipeline.publication-readback.v1" || record.previousSha256 !== lastDigest) return null;
      latest = record;
      lastDigest = createHash("sha256").update(line).digest("hex");
    }
    return latest?.status === "confirmed" && typeof latest.remote === "string" && typeof latest.destination === "string"
      ? { remote: latest.remote, destination: latest.destination }
      : null;
  } catch { return null; }
}

export function main(args = process.argv.slice(2), {
  write = process.stdout.write.bind(process.stdout),
  writeError = process.stderr.write.bind(process.stderr),
  drive = drivePushInit,
} = {}) {
  const options = parseArgs(args);
  if (options.help) {
    write(`${usage()}\n`);
    return 0;
  }
  if (options.error) {
    writeError(`${usage()}\n${options.error}\n`);
    return 2;
  }
  if (options.target === true) {
    const root = realpathSync(resolve(options.root));
    // Local git reads only: no network, no push-init --help, no repository view, no ls-remote.
    const rawGit = (gitArgs) => { const out = spawnSync("git", ["-C", root, ...gitArgs], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] }); return out.status === 0 ? String(out.stdout ?? "").trim() : null; };
    const answer = withPrFlowTargetHint(root, readPushTargetFacts({ root, rawGit, by: options.by ?? null, fallbackTarget: readPublicationReadbackFallbackTarget(root) }));
    write(`${JSON.stringify({ schema: TARGET_SCHEMA, ...answer }, null, 2)}\n`);
    return answer.status === "configured" ? 0 : 1;
  }
  const result = drive({
    rootDir: options.root, by: options.by, remote: options.remote, destination: options.destination,
    base: options.base ?? null, candidate: options.candidate ?? null, recordRef: options["record-ref"] ?? null, checkpoint: options.checkpoint === true,
    prMerge: options.prMerge === true, prBase: options.prBase ?? null, mergeMethod: options.mergeMethod ?? null, deleteRemoteBranch: options.deleteRemoteBranch ?? null,
    transport: options.transport ?? null,
  });
  const ready = ["chat-ready", "signature-required", "checkpoint-ready", "deliver-verified-candidate", "merged-ready"].includes(result.outcome);
  // C19-G5: the typed runbook link (push path, the driver step) is added last, once per session, and always on a refusal.
  const attached = attachRunbookLink(result, { pathId: "push", step: "driver", refused: !ready, rootDir: options.root });
  const printed = formatPushInitStdout(attached, { root: options.root, ready, fullOutput: options.fullOutput === true });
  write(`${JSON.stringify(printed, null, 2)}\n`);
  return ready ? 0 : 1;
}

if (isDirectInvocation(import.meta.url)) process.exit(main());
