// SPDX-License-Identifier: SUL-1.0
// Guard module "push-prepare-cli-support" (layer 0), split out of push-prepare.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { PR_MERGE_METHODS, readProjectBranchModel, resolvePrMergeBindingForPush } from "../lib/pr-merge-core.mjs";
import { commandText } from "../lib/signed-proof-wait.mjs";
import { spawnSyncClosed } from "../lib/sync-process.mjs";
import { pipelineOwnedRemedy } from "../lib/pipeline-owned-files.mjs";
import { LEGACY_STATE, NEUTRAL_STATE } from "../lib/project-authority.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { statePath } from "./pipeline-state.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { EVIDENCE_FRESHNESS_CODES, evidenceFreshnessFailureCodes } from "../lib/evidence-freshness-codes.mjs";
import { evidenceCarriedForward } from "../lib/evidence-carry-forward-reader.mjs";
import { verifyEvidenceSatisfiesBoundary } from "../lib/verify-selection.mjs";
import { RELEASE_PROMOTION_DEFAULT_PATH, SECURITY_EVIDENCE_DEFAULT_PATH, validateReleasePromotionEnvelope } from "../lib/release-promotion-envelope.mjs";
import { DESTINATION_RE, REMOTE_RE } from "../lib/push-prepare-core.mjs";
import { readThreatModelRiskAcceptances } from "../lib/push-threat-model-gate.mjs";

export { hasSealedMiniLowRiskClose, sealedMiniCloseStatus } from "../lib/publication-review-requirement.mjs";

export const USAGE = "Usage: push-prepare.mjs --by <name> --remote <remote> --destination refs/heads/<branch>";

export const PIPELINE_STATE_SCRIPT_PATH = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));
export const PR_MERGE_EXECUTOR_SCRIPT_PATH = fileURLToPath(new URL("./pr-merge-executor.mjs", import.meta.url));

const stripHeads = (ref) => (typeof ref === "string" && ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref);
const isValidBranchRef = (value) => DESTINATION_RE.test(value ?? "") && !value.includes("..") && !value.endsWith("/") && !value.includes("//");

export function normalizePrMergeArgs({ prMerge = false, prBase = undefined, mergeMethod = undefined, deleteRemoteBranch = undefined } = {}, { destination = null, checkpoint = false, target = false } = {}) {
  const hasAny = prMerge === true || prBase !== undefined || mergeMethod !== undefined || deleteRemoteBranch !== undefined;
  if (!hasAny) return { enabled: false };
  if (target) return { error: "--pr-merge/--pr-base/--merge-method/--delete-remote-branch cannot be combined with --target" };
  if (checkpoint) return { error: "--pr-merge/--pr-base/--merge-method/--delete-remote-branch cannot be combined with --checkpoint" };
  if (!prMerge && prBase === undefined) return { error: "--merge-method and --delete-remote-branch require --pr-merge or --pr-base" };
  const resolvedBase = prBase ?? "refs/heads/main";
  if (!isValidBranchRef(resolvedBase)) return { error: "--pr-base must be a full refs/heads/<branch> ref." };
  if (typeof destination === "string" && destination !== "" && resolvedBase === destination) {
    return { error: "PR-MERGE-SELF-TARGET: --pr-base and --destination must not be identical" };
  }
  const resolvedMethod = mergeMethod ?? "merge";
  if (!PR_MERGE_METHODS.includes(resolvedMethod)) {
    return { error: `--merge-method must be one of: ${PR_MERGE_METHODS.join(", ")}.` };
  }
  let resolvedDelete = false;
  if (deleteRemoteBranch !== undefined) {
    if (deleteRemoteBranch === true || deleteRemoteBranch === "true") resolvedDelete = true;
    else if (deleteRemoteBranch === false || deleteRemoteBranch === "false") resolvedDelete = false;
    else return { error: '--delete-remote-branch must be "true" or "false".' };
  }
  return { enabled: true, prMerge: true, prBase: resolvedBase, mergeMethod: resolvedMethod, deleteRemoteBranch: resolvedDelete };
}

export function validatePushInitPrMergeArgs(output) {
  const check = normalizePrMergeArgs({
    prMerge: output.prMerge === true,
    prBase: output["pr-base"],
    mergeMethod: output["merge-method"],
    deleteRemoteBranch: output["delete-remote-branch"],
  }, { destination: output.destination, checkpoint: output.checkpoint === true, target: output.target === true });
  if (check.error) return check.error;
  if (check.enabled) {
    output.prMerge = true;
    output.prBase = check.prBase;
    output.mergeMethod = check.mergeMethod;
    output.deleteRemoteBranch = check.deleteRemoteBranch;
  }
  return null;
}

export function buildPrMergePrepareFlags(parsed) {
  if (!parsed?.prMerge && typeof parsed?.prBase !== "string") return [];
  return [
    "--pr-base", parsed.prBase ?? "refs/heads/main",
    "--merge-method", parsed.mergeMethod ?? "merge",
    "--delete-remote-branch", String(Boolean(parsed.deleteRemoteBranch)),
  ];
}

export function buildPrMergeCliArgs({ prMerge = false, prBase = null, mergeMethod = null, deleteRemoteBranch = null } = {}) {
  const argv = [];
  if (prMerge) argv.push("--pr-merge");
  if (prBase !== null) argv.push("--pr-base", prBase);
  if (mergeMethod !== null) argv.push("--merge-method", mergeMethod);
  if (deleteRemoteBranch !== null && deleteRemoteBranch !== undefined) argv.push("--delete-remote-branch", String(deleteRemoteBranch));
  return argv;
}

export function writePrMergeSubjectFile(dir, subject, subjectSha256) {
  const relPath = `scratch/push-pr-merge-subject-${String(subjectSha256).slice(0, 16)}.json`;
  mkdirSync(join(dir, "scratch"), { recursive: true });
  writeFileSync(join(dir, relPath), `${JSON.stringify({ ...(subject ?? {}) }, null, 2)}\n`, "utf8");
  return relPath;
}

export function buildPrMergeFollowOn({ dir, remote, destination, prBase, mergeMethod, deleteRemoteBranch, renderCommand }) {
  const render = renderCommand ?? (({ label, executable, argv }) => ({ text: `Step: ${label}\nPOSIX:\n${commandText({ executable, argv }, "linux")}\nPowerShell:\n${commandText({ executable, argv }, "win32")}` }));
  const prCreate = render({
    label: "agent pr create",
    executable: "gh",
    argv: ["pr", "create", "--base", stripHeads(prBase), "--head", stripHeads(destination)],
  }).text;
  const prMergeExecute = render({
    label: "agent pr merge",
    executable: process.execPath,
    argv: [
      PR_MERGE_EXECUTOR_SCRIPT_PATH, "execute",
      "--root", dir,
      "--pr", "<PR_NUMBER>",
      "--remote", remote,
      "--head-ref", destination,
      "--base-ref", prBase,
      "--merge-method", mergeMethod,
      "--delete-remote-branch", String(Boolean(deleteRemoteBranch)),
    ],
  }).text;
  return { prCreate, prMergeExecute };
}

export function resolveDefaultBaseBranch(root, remote, rawGit = null) {
  if (typeof remote !== "string" || !REMOTE_RE.test(remote)) return "refs/heads/main";
  const prefix = `refs/remotes/${remote}/`;
  let sym = null;
  if (typeof rawGit === "function") {
    sym = rawGit(["symbolic-ref", "--quiet", `${prefix}HEAD`]);
  } else if (typeof root === "string" && root !== "") {
    const res = spawnSyncClosed("git", ["-C", root, "symbolic-ref", "--quiet", `${prefix}HEAD`], { encoding: "utf8", timeout: 5000 });
    if (isSuccessfulSpawn(res) && typeof res.stdout === "string") sym = res.stdout.trim();
  }
  if (typeof sym === "string" && sym.startsWith(prefix)) {
    const candidate = `refs/heads/${sym.slice(prefix.length)}`;
    if (isValidBranchRef(candidate)) return candidate;
  }
  return "refs/heads/main";
}

export function withPrFlowTargetHint(root, answer, rawGit = null) {
  if (answer?.status !== "configured") return answer;
  if (readProjectBranchModel(root) !== "pr-flow") return answer;
  const defaultBase = resolveDefaultBaseBranch(root, answer.remote, rawGit);
  if (answer.destination === defaultBase) return answer;
  return {
    ...answer,
    branchModel: "pr-flow",
    prMergeCommand: `${answer.command} --pr-merge --pr-base ${defaultBase} --merge-method merge --delete-remote-branch true`,
  };
}

export function applyChatPrMerge(dir, parsed, report, deps = {}) {
  const resolveFn = deps.resolvePrMergeBindingForPush ?? resolvePrMergeBindingForPush;
  const resolved = resolveFn({
    dir,
    remote: parsed.remote,
    destination: parsed.destination,
    prBase: parsed.prBase,
    mergeMethod: parsed.mergeMethod,
    deleteRemoteBranch: String(Boolean(parsed.deleteRemoteBranch)),
  });
  if (!resolved.ok) {
    report.ready = false;
    report.checks.push({ id: "pr-merge-binding", ok: false, code: resolved.code, message: resolved.message });
    return false;
  }
  report.prMerge = resolved.prMerge;
  return true;
}

export function prMergeResultFields(prepare) {
  return {
    ...(prepare.report?.prMerge ? { prMerge: prepare.report.prMerge } : {}),
    ...(prepare.lines?.prMergeFollowOn ? { prMergeFollowOn: prepare.lines.prMergeFollowOn } : {}),
  };
}

export const PUSH_THREAT_MODEL_PATH = "project/push-threat-model.md";

const INCOMPLETE_CLOSE_PHASES = new Set(["feature-close-prepared", "tracked-close-finalized", "candidate-frozen", "final-verify-green", "cleanup-complete"]);
const TERMINAL_CLOSE_PHASES = new Set(["closed-local", "delivered", "release-eligible", "promoted"]);

/** Blocks non-checkpoint pushes when a coordinator close lifecycle for the current/last feature is stuck before closed-local. */
export function checkIncompleteFeatureClose(dir, { commonDir, by, stateRead } = {}) {
  if (typeof commonDir !== "string" || commonDir === "") return null;
  const state = stateRead?.status === "ok" ? stateRead.state : null;
  const targetFeatureId = state?.activeFeature?.id ?? state?.closedFeatures?.at(-1)?.id ?? null;
  if (typeof targetFeatureId !== "string" || targetFeatureId === "") return null;
  const lastClosedLifecycleId = !state.activeFeature ? (state.closedFeatures?.at(-1)?.coordinatorClose?.lifecycleId ?? null) : null;
  const closeRoot = join(commonDir, "agent-pipeline", "publication-close");
  let dirs;
  try { dirs = readdirSync(closeRoot).slice(0, 256); } catch { return null; }
  const entries = [];
  for (const entry of dirs) {
    let coord = null;
    try { coord = JSON.parse(readFileSync(join(closeRoot, entry, "coordinator.json"), "utf8")); } catch { continue; }
    if (coord && typeof coord === "object" && coord.featureId === targetFeatureId) {
      const lifecycleId = typeof coord.lifecycleId === "string" && coord.lifecycleId !== "" ? coord.lifecycleId : entry;
      entries.push({ lifecycleId, coord });
    }
  }
  for (const { lifecycleId, coord } of entries) {
    if (!INCOMPLETE_CLOSE_PHASES.has(coord.phase)) continue;
    if (lastClosedLifecycleId !== null) {
      if (lifecycleId !== lastClosedLifecycleId) continue;
    } else if (entries.some((other) => other.lifecycleId !== lifecycleId && TERMINAL_CLOSE_PHASES.has(other.coord.phase))) {
      continue;
    }
    return {
      id: "feature-close-complete",
      ok: false,
      code: "PUSH-FEATURE-CLOSE-INCOMPLETE",
      featureId: coord.featureId,
      lifecycleId,
      phase: coord.phase,
      message: `Feature "${coord.featureId}" close lifecycle ${lifecycleId} is incomplete (phase "${coord.phase}", not "closed-local").`,
      remedy: `Finish closing the feature before pushing: node \${PIPELINE_PLUGIN_ROOT}/scripts/finish-feature.mjs --one-shot --root ${dir} --by ${by || "<name>"} --architecture-impact ${coord.architectureImpact || "no-architecture-impact"} --resume-lifecycle-id ${lifecycleId}`,
    };
  }
  return null;
}

/** Builds a non-blocking push-prepare notice when agent-proposed risk acceptances appear in `project/push-threat-model.md`. */
export function threatModelRiskAcceptanceNotice(root, threatModelPath = PUSH_THREAT_MODEL_PATH) {
  const entries = readThreatModelRiskAcceptances(root, { threatModelPath });
  if (entries.length === 0) return null;
  const quoted = entries.map((entry) => `"${entry}"`).join("; ");
  return {
    id: "push-threat-model-risk-acceptances",
    code: "PUSH-THREAT-MODEL-AGENT-RISK-ACCEPTANCES",
    agentProposedAcceptances: entries,
    message: `Notice: ${threatModelPath} states ${entries.length} agent-proposed risk acceptance(s) (signing decides): ${quoted}.`,
  };
}

export function readCandidateSource(dir, commit, path) {
  const listed = spawnSync("git", ["-C", dir, "ls-tree", "--name-only", commit, "--", path],
    { encoding: "utf8", shell: false, timeout: 5000 });
  if (listed.status !== 0) throw new Error("candidate source tree unavailable");
  if (String(listed.stdout).trim() === "") return null;
  const shown = spawnSync("git", ["-C", dir, "show", `${commit}:${path}`],
    { encoding: null, shell: false, timeout: 5000, maxBuffer: 1048576 });
  if (shown.status !== 0 || !Buffer.isBuffer(shown.stdout)) throw new Error("candidate source bytes unavailable");
  return shown.stdout;
}

export function readCandidateState(dir, commit, readSource) {
  try {
    const selected = relative(resolve(dir), statePath(dir)).split(sep).join("/");
    const present = [...new Set([selected, NEUTRAL_STATE, LEGACY_STATE])]
      .map(path => readSource(path)).filter(bytes => bytes !== null);
    if (present.length !== 1) return { status: "unavailable" };
    return { status: "ok", state: JSON.parse(present[0].toString("utf8")) };
  } catch { return { status: "unavailable" }; }
}

export function parseArgs(argv) {
  // A Codex run copied `--close` from the flow document, added the push flags, and got only the usage line back.
  if (argv.includes("--close")) return { error: "push-prepare.mjs --close takes no other flag: run it alone, after the signed push." };
  const values = {};
  let checkpoint = false;
  let prMerge = false;
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    // `--checkpoint` and `--pr-merge` are value-less flags.
    if (flag === "--checkpoint") {
      checkpoint = true;
      index -= 1;
      continue;
    }
    if (flag === "--pr-merge") {
      prMerge = true;
      index -= 1;
      continue;
    }
    const value = argv[index + 1];
    if (typeof flag !== "string" || !flag.startsWith("--") || typeof value !== "string" || value.startsWith("--")) {
      return { error: USAGE };
    }
    values[flag.slice(2)] = value;
  }
  if (typeof values.by !== "string" || values.by.trim() === "") return { error: `${USAGE}\n--by is required and must be non-empty.` };
  if (!REMOTE_RE.test(values.remote ?? "")) return { error: `${USAGE}\n--remote must be a safe remote name.` };
  if (!DESTINATION_RE.test(values.destination ?? "")) return { error: `${USAGE}\n--destination must be a full refs/heads/<branch> ref.` };
  const prMergeCheck = normalizePrMergeArgs({
    prMerge,
    prBase: values["pr-base"],
    mergeMethod: values["merge-method"],
    deleteRemoteBranch: values["delete-remote-branch"],
  }, { destination: values.destination, checkpoint });
  if (prMergeCheck.error) return { error: `${USAGE}\n${prMergeCheck.error}` };
  const parsed = { by: values.by, remote: values.remote, destination: values.destination };
  if (checkpoint) parsed.checkpoint = true;
  if (prMergeCheck.enabled) {
    parsed.prMerge = true;
    parsed.prBase = prMergeCheck.prBase;
    parsed.mergeMethod = prMergeCheck.mergeMethod;
    parsed.deleteRemoteBranch = prMergeCheck.deleteRemoteBranch;
  }
  return parsed;
}

export function gitOutput(dir, args, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (!isSuccessfulSpawn(result) || typeof result.stdout !== "string") return null;
  return result.stdout.trim();
}

/** Untrimmed `git status --porcelain` output (see `foldPendingPushApprovalWrite`'s use). */
export function rawGitStatus(dir, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["-C", dir, "status", "--porcelain"], { encoding: "utf8" });
  if (!isSuccessfulSpawn(result) || typeof result.stdout !== "string") return null;
  return result.stdout;
}

export function resolveHeadCommit(dir, deps = {}) {
  if (typeof deps.gitHead === "function") return deps.gitHead(dir);
  return gitOutput(dir, ["rev-parse", "HEAD"], deps);
}

export function checkWorkingTreeClean(dir, deps = {}) {
  const status = typeof deps.gitStatus === "function" ? deps.gitStatus(dir) : gitOutput(dir, ["status", "--porcelain"], deps);
  if (status === null) {
    return { id: "working-tree-clean", ok: false, message: "could not determine working-tree status (git status --porcelain failed).", remedy: "git status" };
  }
  if (status !== "") {
    return { id: "working-tree-clean", ok: false, message: "the working tree is not clean.", remedy: pipelineOwnedRemedy(status, dir) ?? "git status  # then commit or stash the listed changes" };
  }
  return { id: "working-tree-clean", ok: true, message: "working tree is clean." };
}

export function readJson(path, deps) {
  try {
    const raw = (deps.readFile ?? readFileSync)(path, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Returns the exact bytes and parsed projection of one consumer input. */
function readEvidenceInput(path, deps) {
  try {
    const raw = (deps.readFile ?? readFileSync)(path, "utf8");
    return { raw, data: JSON.parse(raw) };
  } catch {
    return null;
  }
}

/**
 * Matches `checkEvidenceFreshness()` in `guard-push.mjs` (`exitCode === 0` and
 * `commit === sourceCommit`) exactly -- never a looser approximation. This is
 * the ONLY contract this function checks; it does not reproduce the deeper
 * `checkSecurityEvidenceBinding()` policy-completeness checks guard-push.mjs
 * additionally runs for `evidence/security-latest.json` when a security gate
 * is configured, so a green result here is necessary, not sufficient, for
 * that file -- the same freshness floor both evidence files share.
 *
 * NVA-J-PUSHPREPGATE: `pushPrepareReport()` below calls this for
 * `evidence/security-latest.json` ONLY when `isSecurityGateActive()` says the
 * gate is actually configured and not `"off"` -- mirroring guard-push.mjs's
 * own `securityGate && securityGate.mode !== "off"` condition, so
 * `gates.security: "off"` genuinely removes the requirement here too, rather
 * than being demanded unconditionally regardless of the setting.
 */
/**
 * Resolves the remedy for a stale/missing evidence file to the PROJECT'S OWN
 * calibrated `verify` command -- never a path hardcoded to this repository's
 * own source-only tree layout (AC-11, the consumer-safe-path checker under
 * this repository's own build tooling). Reuses the same calibration-tier
 * resolver `security-scan.mjs` already routes
 * through (`resolveAuthorityArtifactPath`, `../lib/project-authority.mjs`)
 * rather than inventing a second calibration reader. An absent, unreadable, or
 * malformed calibration -- or one with no `verify` key -- degrades honestly:
 * it never invents a command and never falls back to a source-only path.
 */
export function resolveVerifyRemedyPlan(dir, relPath, deps = {}) {
  // C23 (Claude greenfield): "the configured producer" named nothing the run could find, so it reported the producer as not configured and stopped.
  if (relPath !== "evidence/verify-latest.json") return { kind: "manual", reason: `Run node ${JSON.stringify(fileURLToPath(new URL("./security-scan.mjs", import.meta.url)))} --root ${JSON.stringify(dir)} --remote <push-remote> once HEAD is final: it writes ${relPath} bound to the push remote for the current HEAD (a local-only scan without --remote is refused by guard-push). Verify preparation does not regenerate security evidence, and a feature close writes it on its own.` };
  const script = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
  const base = typeof deps.verifyBase === "string" && deps.verifyBase.trim() && !deps.verifyBase.startsWith("-") ? deps.verifyBase : null;
  return {
    kind: "verify-evidence-repair",
    prepare: { executable: "node", argv: [script, "--root", dir, "--prepare"] },
    prerequisite: "Review and commit the generated consumer adapter before producing evidence at the resulting candidate.",
    produce: { executable: "node", argv: [script, "--root", dir, "--mode", "push", ...(base ? ["--base", base] : []), "--out", relPath], executableNow: base !== null, unresolvedInputs: base ? [] : ["verified-base"] },
  };
}

// N24 (PO tile answer 2026-11-01): when the push needs a Critic-bound Verify, --mode push refuses the Critic carry input (VEP-CRITIC-CARRY-INPUT).
// The route that worked for a consumer is release mode with the same base and carry inputs, overwriting in place without shell mv/rm.
const CRITIC_BOUND_VERIFY_RELEASE_ROUTE = "If the push needs a Critic-bound Verify (--critic-packet-id with --critic-evidence-feature-id), --mode push refuses it (VEP-CRITIC-CARRY-INPUT): run the same command with --mode release and those Critic inputs and --out evidence/verify-latest.json instead. verify-evidence-producer.mjs overwrites evidence/verify-latest.json in place; do not mv or rm it via shell.";

const CRITIC_PACKET_HEX32 = /^[a-f0-9]{32}$/u;

function resolveClosedFeatureCriticVerifyAction(dir, script, relPath, deps = {}) {
  if (typeof dir !== "string" || dir === "" || relPath !== "evidence/verify-latest.json") return null;
  try {
    const state = readJson(statePath(dir), deps);
    if (!state || state.activeFeature != null || !Array.isArray(state.closedFeatures) || state.closedFeatures.length === 0) return null;
    const closedId = state.closedFeatures.at(-1)?.id;
    if (typeof closedId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(closedId)) return null;
    let packetId = null;
    const auditReq = readJson(join(dir, "specs", closedId, "evidence", "audit-request.json"), deps);
    const lifecycle = typeof auditReq?.criticVerifyLifecycleId === "string" && /^[a-f0-9]{64}$/u.test(auditReq.criticVerifyLifecycleId)
      ? auditReq.criticVerifyLifecycleId
      : null;
    if (lifecycle !== null) {
      const commonRaw = gitOutput(dir, ["rev-parse", "--git-common-dir"], deps);
      if (commonRaw) {
        const commonDir = resolve(dir, commonRaw);
        const receipt = readJson(join(commonDir, "agent-pipeline", "critic-verify-lifecycle", `${lifecycle}.json`), deps);
        const known = receipt?.critic?.packetId ?? receipt?.receipt?.critic?.packetId;
        if (CRITIC_PACKET_HEX32.test(known ?? "")) packetId = known;
      }
    }
    if (packetId === null) return null;
    return {
      executable: "node",
      argv: [script, "--root", dir, "--mode", "release", "--critic-packet-id", packetId, "--critic-evidence-feature-id", closedId, "--out", relPath],
    };
  } catch {
    return null;
  }
}

export function resolveVerifyRemedy(dir, relPath, deps = {}) {
  const plan = resolveVerifyRemedyPlan(dir, relPath, deps);
  if (plan.kind === "manual") return plan.reason;
  const render = action => [action.executable, ...action.argv.map(value => JSON.stringify(value))].join(" ");
  const hasAdapter = typeof dir === "string" && dir !== ""
    && (existsSync(join(dir, ".agent-pipeline", "verify-adapter.mjs")) || existsSync(join(dir, "project", "verify-adapter.mjs")));
  if (!plan.produce.executableNow) {
    const script = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
    const closedCriticAction = resolveClosedFeatureCriticVerifyAction(dir, script, relPath, deps);
    if (closedCriticAction !== null) {
      return `${render(closedCriticAction)}\nverify-evidence-producer.mjs overwrites ${relPath} in place; do not mv or rm it via shell.`;
    }
  }
  const produceLine = plan.produce.executableNow ? render(plan.produce) : "No verified base is known here. A project that was never pushed has none: do not guess one and do not stop for it. Finish the feature close first; its closed-local result names the exact Critic-bound command in its pushEvidence field. Only a push without a Critic-bound Verify invokes verify-evidence-producer.mjs with --root, --mode push, --base and --out; never invoke the product verify command as an evidence writer.";
  return hasAdapter
    ? `${produceLine}\n${CRITIC_BOUND_VERIFY_RELEASE_ROUTE}`
    : `${render(plan.prepare)}\n${plan.prerequisite}\n${produceLine}\n${CRITIC_BOUND_VERIFY_RELEASE_ROUTE}`;
}

export function checkEvidenceFreshness(id, relPath, dir, headCommit, deps = {}) {
  const path = join(dir, relPath);
  const evidenceInput = readEvidenceInput(path, deps);
  const data = evidenceInput?.data ?? null;
  const remedy = resolveVerifyRemedy(dir, relPath, deps);
  const remedyPlan = resolveVerifyRemedyPlan(dir, relPath, deps);
  // The verdict (which failure, in which order) comes from the shared function; this function keeps its messages, remedies and I/O.
  let promotedFrom = null;
  let promotedVia = "release-promotion-envelope";
  const isVerify = id === "verify-evidence" || id === "verify-evidence-bound";
  const promotedByEnvelope = () => {
    const promotionPath = join(dir, RELEASE_PROMOTION_DEFAULT_PATH);
    const promotionEnvelope = deps.promotionEnvelope ?? readJson(promotionPath, deps);
    if (promotionEnvelope === null) return false;
    const validator = deps.validateReleasePromotionEnvelope ?? validateReleasePromotionEnvelope;
    const verifyInput = isVerify
      ? evidenceInput
      : readEvidenceInput(join(dir, VERIFY_EVIDENCE_DEFAULT_PATH), deps);
    const securityInput = id === "security-evidence"
      ? evidenceInput
      : readEvidenceInput(join(dir, SECURITY_EVIDENCE_DEFAULT_PATH), deps);
    const validation = verifyInput && securityInput ? validator(promotionEnvelope, {
      repoDir: dir,
      targetBoundary: "push",
      // Re-read and explicitly bind both canonical consumer inputs.
      verifyEvidence: verifyInput.data,
      securityEvidence: { path: SECURITY_EVIDENCE_DEFAULT_PATH, raw: securityInput.raw, data: securityInput.data },
      deps,
    }) : { ok: false, reason: "promotion-input-missing" };
    return validation.ok && validation.sourceCommit === data.commit && validation.recordCommit === headCommit;
  };
  // Candidate 19 (active by default): a record bound to an earlier commit is also carried across evidence-only commits when the closed
  // evidence set, the unchanged product tree, the ancestor check and (for Security) a clean secret scan of the passed-over commits all
  // hold. The readback names the passed-over commits so a reader can re-check them.
  let passedOver = [];
  let provenance = null;
  let productPathsRefusal = null;
  const promoted = () => {
    if (!isVerify && id !== "security-evidence") return false;
    if (promotedByEnvelope()) {
      promotedFrom = data.commit;
      return true;
    }
    // C72b R5: the one decision is the shared reader's (it also names the documentation-only class, R4); push preparation keeps no second copy of it.
    const carried = (deps.evidenceCarriedForward ?? evidenceCarriedForward)({
      root: dir, record: data, kind: isVerify ? "verify" : "security", candidateCommit: headCommit,
    });
    if (typeof carried.productPathsRefusal === "string") productPathsRefusal = carried.productPathsRefusal;
    if (carried.carried === true) {
      promotedFrom = data.commit;
      promotedVia = "evidence-only carry-forward";
      // C66-TJ2: a Verify record reused because the declared product set is byte-identical; the stored provenance is printed.
      if (carried.reason === "PRODUCT-SET-IDENTICAL" || carried.reason === "DOCS-ONLY") {
        promotedVia = carried.reason === "DOCS-ONLY" ? "docs-only carry-forward" : "product-set carry-forward";
        provenance = carried.provenance ?? null;
      }
      passedOver = Array.isArray(carried.passedOverCommits) ? carried.passedOverCommits : [];
      return true;
    }
    return false;
  };
  const [code] = evidenceFreshnessFailureCodes({
    data, expectedCommit: headCommit, promoted, isVerify,
    satisfiesPushBoundary: () => verifyEvidenceSatisfiesBoundary(data, "push"), firstOnly: true,
  });
  if (code === EVIDENCE_FRESHNESS_CODES.MISSING) return { id, ok: false, code, message: `${relPath} is missing or unreadable.`, remedy, remedyPlan };
  if (code === EVIDENCE_FRESHNESS_CODES.EXIT_NOT_ZERO) return { id, ok: false, code, message: `${relPath}: exitCode=${JSON.stringify(data.exitCode)} (expected 0).`, remedy, remedyPlan };
  if (code === EVIDENCE_FRESHNESS_CODES.STALE_COMMIT) return { id, ok: false, code, message: `${relPath}: commit=${JSON.stringify(data.commit)} is stale (HEAD is ${JSON.stringify(headCommit)}).${productPathsRefusal === null ? "" : ` productPaths ignored: ${productPathsRefusal}.`}`, remedy, remedyPlan };
  if (code === EVIDENCE_FRESHNESS_CODES.NOT_PUSH_BOUNDARY) return { id, ok: false, code, message: `${relPath}: Verify evidence was not produced for the push boundary.`, remedy: `${remedy} --mode push`, remedyPlan };
  if (promotedFrom !== null) {
    const passed = passedOver.length > 0 ? `; passed over ${passedOver.map((commit) => String(commit).slice(0, 8)).join(", ")}` : "";
    const stored = provenance === null ? "" : `; provenance ${JSON.stringify(provenance)}`;
    return { id, ok: true, message: `${relPath} is fresh and green at HEAD (promoted from ${promotedFrom.slice(0, 8)} via ${promotedVia}${passed}${stored}).`, ...(provenance === null ? {} : { provenance }) };
  }
  return { id, ok: true, message: `${relPath} is fresh and green at HEAD.` };
}
