#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Produce `pipeline.verify-evidence.v0` for a project's OWN configured verify
 * command, bound to the exact candidate commit and tree.
 *
 * THE GAP THIS CLOSES. `critic-dispatch-preflight.mjs` requires a fresh
 * candidate-bound `pipeline.verify-evidence.v0` artifact and refuses with
 * `CDP-EVIDENCE-REQUIRED` without one. Nothing in the plugin wrote one, so a
 * consumer project reaching its first Critic review had to author a verify
 * runner itself, or hand-write the JSON -- the fabricated evidence the schema
 * exists to prevent. This tool is the sanctioned, plugin-shipped way to
 * satisfy that requirement honestly (see
 * backlog/items/2026-08-08-verify-evidence-has-a-schema-consumers-and-no-producer.md,
 * direction 1).
 *
 * WHAT THIS TOOL IS, AND IS NOT. It reads the project's OWN configured verify
 * command from its calibration (`verify` field) and RUNS it; it does not
 * decide what that command should be, and it never invents one. A calibration
 * with no configured command is refused, not defaulted.
 *
 * Refuses rather than writes when:
 *   - the working tree is dirty -- but this repository's own verify entry
 *     point does not refuse silently here: it records the dirty rejection
 *     explicitly as a failing evidence artifact, and this tool follows that
 *     same convention rather than inventing a second one.
 *   - the configured verify command itself exits non-zero: no artifact at
 *     all is written. An evidence file that records a failure as if it were
 *     a pass is worse than none; this is the property the whole binding
 *     exists for.
 *   - the candidate drifts between the start of the run and the end: the
 *     same reasoning that requires binding to commit AND tree, not commit
 *     alone, requires refusing evidence for a run whose tree moved under it.
 *
 * Usage:
 *   node verify-evidence-producer.mjs [--out <repo-relative path>] [--event-out <repo-relative path>] [--root <repo>]
 *   node verify-evidence-producer.mjs --prepare [--root <repo>]
 *   node verify-evidence-producer.mjs --root <repo> --mode <boundary> [--base <ref>] [--no-reuse] [--reuse-product]
 *   node verify-evidence-producer.mjs --root <repo> --mode critic --base <ref> --commit <sha> --out <repo-relative path>
 *
 * `--commit <sha>` produces the evidence for that EARLIER local commit and its tree in a temporary
 * worktree (inside the git common directory, removed afterwards, success or failure) instead of in
 * the checkout, so a Critic's evidence can be made while a Goldfish keeps working there. The
 * checkout's files, index and HEAD are not touched; only the `--out` file is written into it. The
 * release and push modes, the Critic-bound options and `--event-out` are refused (VEP-COMMIT-MODE).
 * A commit that is not a local object is refused with VEP-COMMIT-NOT-LOCAL; the named commit's own
 * committed files are what runs, so untracked, ignored dependencies of the checkout are absent.
 *
 * Existing projects explicitly prepare and commit the deterministic adapter
 * first; onboarding seeds it in the portable transaction. Runs never seed it.
 * Each replacement run removes prior canonical success before any checks.
 * Baseline calibration/contract checks may resume on the identical candidate;
 * manifest validation and the opaque product command execute freshly.
 *
 * `--out` defaults to `VERIFY_EVIDENCE_DEFAULT_PATH` (../lib/verify-evidence-path.mjs)
 * -- the same path `guard-push.mjs` and `push-prepare.mjs` read -- so a bare
 * invocation with no `--out` flag produces exactly the file the push gate
 * consumes. An explicit `--out` still overrides it for a supplementary run.
 * `--event-out` is optional. When present, one aggregate terminal verification
 * action is written after source durability/readback. Without it, source output
 * and exit behavior remain unchanged.
 *
 * Exit 0: evidence written for a passing run. Exit 1: the working tree was
 * dirty -- an artifact recording that explicitly IS written. Exit 2: the
 * configured verify command failed, the candidate drifted mid-run, or the
 * calibration names no usable command -- nothing is written.
 */
import { randomBytes, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { resolveAuthorityArtifactPath } from "../lib/project-authority.mjs";
import { readRecordedFitnessObservation, readRigorVerifyObservation } from "../lib/rigor-lifecycle.mjs";
import { architectureVerdictLabel, currentArchitectureProjection, fitnessObservationVerdictLabel } from "../lib/architecture-verdict-label.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { resolveGitCommonDir } from "../lib/guard-dispatch-budget-core.mjs";
import { describeWindowsAuthorityRefusal } from "../lib/windows-authority-readiness.mjs";
import { hardenWindowsPrivateDirectory } from "../lib/windows-private-state.mjs";
import { discardConsumedUntrackedResumeHint, porcelainPaths } from "../lib/pipeline-owned-files.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { uncoveredTestFilesWarning } from "../lib/verify-command-preflight.mjs";
import { loadResidualAcceptanceDepsForPacket } from "../lib/critic-verify-readiness.mjs";
import { inspectConsumedCriticEvidenceCarryForward, readBoundConsumedCriticReceipt,
  readCriticVerifyLifecycle, recordCriticVerifyLifecycle } from "../lib/critic-verify-lifecycle.mjs";
import { compileVerifySuites, ensureVerifyRunRecordsDirectory, loadVerifyResumeArtifacts, runVerifyJournal, sealVerifyCleanupRegistration, verifySuiteArtifactName, verifyWindowsRegisterCommon } from "./verify-journal.mjs";
import { MAX_LOG_BYTES, readPrivateBytes } from "./verify-journal-cli-support.mjs";
import { defaultProcessStartIdentity, registerVerifyRunRecord, settleVerifyRunRecord } from "../lib/verify-run-record.mjs";
import { createPublicVerifyRunEvidence, digestJson, planVerifyResume } from "../lib/verify-resume.mjs";
import { planVerifySelection } from "../lib/verify-selection.mjs";
import { assertConsumerVerifyAdapter, consumerVerifyPolicy, CONSUMER_VERIFY_DISPATCHER, prepareConsumerVerify, readConsumerVerifyConfiguration } from "../lib/consumer-verify.mjs";
import { assessPushHookBackstop as realAssessPushHookBackstop } from "./check-clone-provisioning.mjs";
// G20-25: the baseline-security suite's dispatcher, handed to the consumer adapter by URL (no import edge into the scanner tree).
const SECURITY_CLOSE_DISPATCHER = new URL("./security-close-check.mjs", import.meta.url).href;
const BROWSER_SMOKE_DISPATCHER = new URL("./browser-smoke-check.mjs", import.meta.url).href;
const BROWSER_SMOKE_ID = "browser-smoke";
import { prepareCommitWorktreeDependencies } from "../lib/commit-worktree-dependencies.mjs";
import {
  GOVERNANCE_VERIFICATION_TERMINAL_SCHEMA,
  buildGovernanceVerificationAction,
  buildGovernanceVerificationRetry,
  preflightGovernanceVerificationActionOutput,
  writeGovernanceVerificationAction,
} from "../lib/governance-verification-action.mjs";

export const VERIFY_EVIDENCE_SCHEMA = "pipeline.verify-evidence.v0";
const CLI_HELP = [
  "Usage: verify-evidence-producer.mjs [--root <repo>] [--out <repo-relative path>] [--event-out <repo-relative path>] [--mode <work|critic|push|candidate|release>] [--base <ref>] [--commit <sha>] [--no-reuse] [--reuse-product] [--critic-packet-id <id> [--critic-evidence-feature-id <id>] | --critic-reverify-receipt-id <id>]",
  "       verify-evidence-producer.mjs --prepare [--root <repo>]",
  "       verify-evidence-producer.mjs --help",
  "",
  "Runs the repository's configured Verify command and writes candidate-bound evidence.",
  "--reuse-product (not in release mode, never with --no-reuse): the whole-project suite may be taken from a passing receipt of the same candidate commit and tree and the same verify command; without it that suite always runs.",
].join("\n");

export class VerifyEvidenceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VerifyEvidenceError";
    this.code = code;
  }
}
const fail = (code, message) => { throw new VerifyEvidenceError(code, message); };
// C18-2: the refusal names the one sanctioned route; a direct edit of the calibration file is refused (GS-10).
export const noVerifyCommandMessage = (mode) => `${mode} Verify requires configured product verification. Set it with: node <plugin-root>/scripts/pipeline-state.mjs configure-verify --verify-command <project verify command> (do not edit project/pipeline.json directly; GS-10 refuses it).`;
const LIFECYCLE_ID = /^[a-f0-9]{64}$/u;

export function summarizeVerifyFailures(run) {
  return (Array.isArray(run.steps) ? run.steps : []).filter(step => step.exitCode !== 0).slice(0, 32).map(step => {
    const suite = typeof step.name === "string" && /^[a-zA-Z0-9_-]{1,100}$/u.test(step.name) ? step.name : "unknown";
    const result = { suite, exitCode: Number.isSafeInteger(step.exitCode) ? step.exitCode : null, findings: [], diagnostics: "unavailable" };
    if (suite === "unknown") return result;
    const artifact = verifySuiteArtifactName(suite);
    result.logRef = `logs/${artifact}.log`;
    try {
      const logPath = join(run.runDir, result.logRef);
      const stat = lstatSync(logPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) return result;
      const bytes = readFileSync(logPath);
      const receipt = JSON.parse(readFileSync(join(run.runDir, "receipts", `${artifact}.json`), "utf8"));
      if (receipt.suite !== suite || receipt.exitCode !== step.exitCode || receipt.receiptSha256 !== step.receiptSha256 || receipt.log?.fileSha256 !== createHash("sha256").update(bytes).digest("hex")) return result;
      result.diagnostics = "retained-private-log";
      if (suite !== "baseline-repository") return result;
      const parsed = JSON.parse(bytes.toString("utf8"));
      if (parsed.schema !== "pipeline.consumer-baseline-result.v1" || parsed.status !== "failed" || !Array.isArray(parsed.findings)) return result;
      result.findings = parsed.findings.slice(0, 16).filter(f => ["invalid-json", "unreadable-tracked-text", "merge-conflict-marker", "git-diff-check"].includes(f?.code)
        && (f.path === null || (typeof f.path === "string" && f.path.length <= 240 && !/^(?:[\\/]|[a-z]:)/iu.test(f.path) && !f.path.split(/[\\/]/u).includes("..") && !/[\x00-\x1f]/u.test(f.path))))
        .map(f => ({ code: f.code, path: f.path }));
    } catch { /* Missing/malformed diagnostics never change the failed result. */ }
    return result;
  });
}

/**
 * CGF-08: the one architecture projection Verify prints (the same reader the bootstrap orientation uses). The blocking verdict is the one the
 * `baseline-architecture` suite recorded in its own retained log (the check runs in a child process and is never re-run here); it counts
 * only when the log hash-matches this run's receipt. A verdict observed at another candidate (a resumed baseline) is relabelled superseded.
 * No such result (no architecture map, the suite not selected, an unreadable log) leaves the gate part typed "no-blocking-result". The stored
 * fitness observation stays beside it as report-only. Never throws: the projection is printed beside the evidence, it is not part of it.
 */
export function architectureProjectionForRun(root, run, commit) {
  let boundaryVerdict = null;
  try {
    const step = run.steps.find((entry) => entry?.name === "baseline-architecture");
    const artifact = verifySuiteArtifactName("baseline-architecture");
    const logPath = join(run.runDir, "logs", `${artifact}.log`);
    const stat = step === undefined ? null : lstatSync(logPath);
    if (stat?.isFile() && !stat.isSymbolicLink() && stat.size <= 4194304) {
      const bytes = readFileSync(logPath);
      const receipt = JSON.parse(readFileSync(join(run.runDir, "receipts", `${artifact}.json`), "utf8"));
      if (receipt.receiptSha256 === step.receiptSha256 && receipt.log?.fileSha256 === createHash("sha256").update(bytes).digest("hex")) {
        const verdict = JSON.parse(bytes.toString("utf8").split("\n").find((line) => line.startsWith("{")))?.verdict;
        if (verdict !== undefined) boundaryVerdict = architectureVerdictLabel({ ...verdict, currency: verdict.candidate === null || verdict.candidate === commit ? verdict.currency : "superseded" });
      }
    }
  } catch { boundaryVerdict = null; }
  let fitnessLabel = null;
  try {
    const recorded = readRecordedFitnessObservation(root);
    if (recorded) fitnessLabel = fitnessObservationVerdictLabel(recorded);
  } catch { fitnessLabel = null; }
  return currentArchitectureProjection({ boundaryVerdict, fitnessLabel });
}

function git(root, args, timeout = 10_000) {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    env: { LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "" },
    shell: false,
    // Inert off win32; on native Windows it stops each git probe opening a console window.
    windowsHide: true,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (!isSuccessfulSpawn(result)) fail("VEP-GIT", `Git observation failed for ${args[0]}.`);
  return String(result.stdout).trim();
}
// The governed slice queue a dispatch guard creates (lib/pipeline-owned-files.mjs names the same shape).
const SLICE_QUEUE_PATH = /^specs\/[A-Za-z0-9][A-Za-z0-9._-]*\/slice-queue\.json$/u;
const repoRelative = (root, path) => relative(root, path).split(sep).join("/");
// C68 D6 (VEP-DRIFT): the files the baseline-security suite's scan writes into the repository (scripts/security-scan.mjs, delivery evidence;
// the close reads the verdict). The run writes them itself, so they are its own outputs like the Verify targets: in a project whose own
// .gitignore lacks /evidence/ they would otherwise make the candidate dirty. The first three are the named outputs; the fourth is the
// diagnostics sidecar the same scan publishes on Linux (lib/security-scanner-diagnostics-publication.mjs), observed in the regression run.
// Nothing else is exempt.
const SECURITY_SCAN_OUTPUTS = ["evidence/security-latest.json", "evidence/security-latest.v2.json", "evidence/security-latest.v2.verdict.json", "evidence/security-latest.diagnostics.json"];
const runOutputs = (root, target, canonicalTarget) => [target, canonicalTarget, ...SECURITY_SCAN_OUTPUTS.map((path) => resolve(root, path))];
/**
 * "Clean iff no porcelain output", except for the files this run itself owns: the producer's own output
 * target(s) (a failed or aborted attempt leaves them untracked, modified or deleted) and the dispatch
 * guard's slice-queue.json. Every other path still makes the candidate dirty (C18-3, AC-140).
 */
const MAX_DIRTY_DIAGNOSTIC_PATHS = 20;
function candidateIdentity(root, ownOutputs = []) {
  const exempt = new Set(ownOutputs.map((path) => repoRelative(root, path)));
  const porcelain = git(root, ["status", "--porcelain=v1", "--untracked-files=all"]);
  const dirtyPaths = [];
  const untrackedPaths = [];
  const seenDirty = new Set();
  const seenUntracked = new Set();
  let dirty = false;
  for (const line of porcelain.split("\n").filter((entry) => entry.length > 0)) {
    const paths = porcelainPaths(line);
    const nonExempt = paths.filter((path) => !exempt.has(path) && !SLICE_QUEUE_PATH.test(path));
    if (paths.length === 0 || nonExempt.length > 0) dirty = true;
    const isUntracked = line.startsWith("?? ");
    for (const path of nonExempt) {
      const normalized = path.replaceAll("\\", "/");
      if (!seenDirty.has(normalized)) { seenDirty.add(normalized); dirtyPaths.push(normalized); }
      if (isUntracked && !seenUntracked.has(normalized)) { seenUntracked.add(normalized); untrackedPaths.push(normalized); }
    }
  }
  return {
    status: dirty ? "dirty" : "clean",
    commit: git(root, ["rev-parse", "HEAD"]),
    tree: git(root, ["rev-parse", "HEAD^{tree}"]),
    ...(dirty ? {
      dirtyPaths: dirtyPaths.slice(0, MAX_DIRTY_DIAGNOSTIC_PATHS),
      untrackedPaths: untrackedPaths.slice(0, MAX_DIRTY_DIAGNOSTIC_PATHS),
      dirtyPathCount: dirtyPaths.length,
      untrackedPathCount: untrackedPaths.length,
    } : {}),
  };
}

function resolveCommit(root, ref) {
  if (ref === null) return null;
  try { return git(root, ["rev-parse", "--verify", `${ref}^{commit}`]); } catch { return null; }
}

function selectionInputs(root, mode, base, candidateCommit) {
  const baseCommit = resolveCommit(root, base) ?? (mode === "release" ? null : resolveCommit(root, `${candidateCommit}^1`));
  if (baseCommit === null) return { baseCommit, changedPaths: null, forceFullReason: null };
  if (baseCommit === candidateCommit) return { baseCommit, changedPaths: null, forceFullReason: "invalid-base" };
  try { git(root, ["merge-base", "--is-ancestor", baseCommit, candidateCommit]); }
  catch { return { baseCommit, changedPaths: null, forceFullReason: "invalid-base" }; }
  try { return { baseCommit, changedPaths: git(root, ["diff", "--name-only", "-z", baseCommit, candidateCommit, "--"]).split("\0").filter(Boolean) }; }
  catch { return { baseCommit, changedPaths: null, forceFullReason: null }; }
}

function safeOutPath(root, outPath) {
  if (typeof outPath !== "string" || outPath.length === 0 || isAbsolute(outPath)) fail("VEP-PATH", "Out path must be repository-relative.");
  const target = resolve(root, outPath);
  const rel = relative(root, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) || target === root) fail("VEP-PATH", "Out path escapes the repository.");
  if (realpathSync(root) !== root) fail("VEP-PATH", "Repository root must be a physical path.");
  let current = root;
  for (const component of rel.split(sep)) {
    current = resolve(current, component);
    let info;
    try { info = lstatSync(current); }
    catch (error) { if (error.code === "ENOENT") break; throw error; }
    if (info.isSymbolicLink() || realpathSync(current) !== current
      || (current !== target ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)) {
      fail("VEP-PATH", "Out path must contain only physical directories and an ordinary file.");
    }
  }
  return target;
}

function writeEvidence(root, target, evidence) {
  safeOutPath(root, relative(root, target));
  // A tracked previous output was kept during the run (see invalidatePriorOutputs); it is replaced only now.
  rmSync(target, { force: true });
  mkdirSync(dirname(target), { recursive: true });
  safeOutPath(root, relative(root, target));
  // Refuse a newly appeared leaf, including a symlink or hardlink, rather than
  // following it when publishing the replacement evidence.
  writeFileSync(target, `${JSON.stringify(evidence, null, 2)}\n`, { flag: "wx" });
}

/**
 * Critic-bound full candidate/release Verify consumes the reviewed packet.
 * First qualification supplies its packet. A deterministic rerun
 * supplies a previous lifecycle receipt, which must still chain to the exact
 * old evidence and the same consumed private Critic receipt.
 */
function preflightGovernedCriticAdmission({ root, mode, candidate: sourceCandidate,
  criticPacketId, criticReverifyReceiptId, criticEvidenceFeatureId }) {
  if ((criticPacketId === null) === (criticReverifyReceiptId === null)) {
    fail("VEP-CRITIC-REQUIRED", "Governed Verify requires exactly one of --critic-packet-id or --critic-reverify-receipt-id.");
  }
  if (criticEvidenceFeatureId !== null && criticPacketId === null) {
    fail("VEP-CRITIC-CARRY-INPUT", "Evidence-only carry-forward requires a consumed Critic packet ID.");
  }
  const gitCommonDir = resolve(root, git(root, ["rev-parse", "--git-common-dir"]));
  // N22: a PO residual acceptance (private record bound to the Critic receipt) is offered to the Critic readers.
  const residualDeps = loadResidualAcceptanceDepsForPacket({ gitCommonDir, projectDir: root, criticPacketId }) ?? {};
  if (criticPacketId !== null) {
    try {
      if (criticEvidenceFeatureId === null) {
        readBoundConsumedCriticReceipt({ gitCommonDir, criticPacketId, candidate: sourceCandidate }, residualDeps);
      } else {
        inspectConsumedCriticEvidenceCarryForward({ repoRoot: root, gitCommonDir,
          featureId: criticEvidenceFeatureId, criticPacketId, targetCandidate: sourceCandidate }, residualDeps);
      }
    }
    catch (error) { fail(`VEP-${error?.code ?? "CRITIC-INVALID"}`, error?.message ?? "Governed Verify Critic admission failed."); }
    return Object.freeze({ criticPacketId, reusedLifecycleId: null, featureId: criticEvidenceFeatureId });
  }
  if (!LIFECYCLE_ID.test(criticReverifyReceiptId ?? "")) fail("VEP-CRITIC-REVERIFY-ID", "Governed Verify recheck receipt ID is invalid.");
  let metadata;
  try { metadata = readCriticVerifyLifecycle({ repoRoot: root, gitCommonDir, id: criticReverifyReceiptId, candidate: sourceCandidate }); }
  catch (error) { fail(`VEP-${error?.code ?? "CRITIC-REVERIFY"}`, error?.message ?? "Governed Verify recheck receipt is unavailable."); }
  const priorPath = metadata.receipt.verify.evidencePath;
  let priorEvidence;
  try { priorEvidence = JSON.parse(readFileSync(safeOutPath(root, priorPath), "utf8")); }
  catch { fail("VEP-CRITIC-REVERIFY-EVIDENCE", "Governed Verify recheck requires the prior exact evidence."); }
  try { readCriticVerifyLifecycle({ repoRoot: root, gitCommonDir, id: criticReverifyReceiptId, candidate: sourceCandidate, evidencePath: priorPath, evidence: priorEvidence }); }
  catch (error) { fail(`VEP-${error?.code ?? "CRITIC-REVERIFY"}`, error?.message ?? "Governed Verify recheck evidence does not match its private receipt."); }
  if (priorEvidence?.schema !== VERIFY_EVIDENCE_SCHEMA || priorEvidence?.exitCode !== 0
    || priorEvidence?.selection?.mode !== mode || priorEvidence?.selection?.execution !== "full") {
    fail("VEP-CRITIC-REVERIFY-NOT-RELEASE", "Governed Verify recheck requires a prior passing full Verify evidence artifact of the same mode.");
  }
  try {
    const bound = readBoundConsumedCriticReceipt({ gitCommonDir,
      criticPacketId: metadata.receipt.critic.packetId,
      candidate: metadata.receipt.carryForward?.proof.reviewedCandidate ?? sourceCandidate },
    loadResidualAcceptanceDepsForPacket({ gitCommonDir, projectDir: root,
      criticPacketId: metadata.receipt.critic.packetId }) ?? {});
    if (bound.criticReceiptSha256 !== metadata.receipt.critic.receiptSha256
      || bound.critic.packetDigest !== metadata.receipt.critic.packetDigest
      || bound.critic.verdictSha256 !== metadata.receipt.critic.verdictSha256
      || JSON.stringify(bound.critic.reviewRange) !== JSON.stringify(metadata.receipt.critic.reviewRange)) {
      fail("VEP-CRITIC-REVERIFY-CRITIC", "Governed Verify recheck Critic receipt differs from its private lifecycle binding.");
    }
  } catch (error) {
    if (error instanceof VerifyEvidenceError) throw error;
    fail(`VEP-${error?.code ?? "CRITIC-REVERIFY"}`, error?.message ?? "Governed Verify recheck Critic receipt is unavailable.");
  }
  return Object.freeze({ criticPacketId: metadata.receipt.critic.packetId,
    reusedLifecycleId: criticReverifyReceiptId,
    featureId: metadata.receipt.carryForward?.proof.featureId ?? null });
}

const COMMIT_NAME = /^[0-9a-fA-F]{7,64}$/u;
const FULL_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
// A full checkout of a large repository is slower than the 10 s every other git observation gets.
const COMMIT_WORKTREE_TIMEOUT_MS = 300_000;

/**
 * Create `path` and every missing ancestor below `base` as an owner-only directory. The Verify journal
 * keeps its state below the same `agent-pipeline` directories and refuses group- or world-accessible
 * ones, so a directory this run creates first must already be private. Existing directories are left alone.
 */
function mkdirPrivate(base, path) {
  let current = base;
  for (const part of relative(base, path).split(sep).filter(Boolean)) {
    current = join(current, part);
    if (existsSync(current)) continue;
    mkdirSync(current, { mode: 0o700 });
    if (process.platform === "win32") hardenWindowsPrivateDirectory(current);
    else chmodSync(current, 0o700); // the umask may only narrow a mode; state it explicitly anyway
  }
}

/**
 * Keep the familiar checkout label for diagnostics. Root-bound calibration uses
 * verified Git worktree lineage; this basename grants no project identity.
 */
function commitWorktreePath(root, container) { return join(container, basename(resolve(root))); }

/** Remove a temporary named-commit worktree. Never throws; reports whether it is really gone. */
function removeCommitWorktree(root, container) {
  try { git(root, ["worktree", "remove", "--force", commitWorktreePath(root, container)], COMMIT_WORKTREE_TIMEOUT_MS); } catch { /* the filesystem removal below still runs */ }
  try { rmSync(container, { recursive: true, force: true }); } catch { /* reported through the return value */ }
  try { git(root, ["worktree", "prune"], COMMIT_WORKTREE_TIMEOUT_MS); } catch { /* a stale admin record is pruned by the next worktree command */ }
  return !existsSync(container);
}

/**
 * Evidence for a NAMED commit (ALF-D61-AC224, PF-57 (2)). The commit is checked out detached into a
 * temporary worktree inside the git common directory -- invisible to `git status`, so a Goldfish
 * working in the shared checkout never sees it -- and the ordinary run executes there. The shared
 * checkout's files, index and HEAD are never touched: the only thing written into it is the
 * requested evidence file. The worktree is removed on success and on failure.
 *
 * Only the lanes that bind a plain commit/tree are supported. The release and push lanes, the
 * Critic-bound options and an action event are bound to the checkout itself and are refused
 * (VEP-COMMIT-MODE) rather than silently producing evidence bound to something else.
 */
async function produceVerifyEvidenceForCommit({ root, commit, prepareDependencies, ...options }) {
  const { outPath, eventOutPath, mode, criticPacketId, criticReverifyReceiptId, criticEvidenceFeatureId } = options;
  if (["release", "push"].includes(mode) || eventOutPath !== null || criticPacketId !== null || criticReverifyReceiptId !== null || criticEvidenceFeatureId !== null) {
    fail("VEP-COMMIT-MODE", "A named-commit run (--commit) produces work, critic or candidate evidence for that commit alone; the release and push lanes, the Critic-bound options and an action event bind the checkout itself. Run those without --commit in the checkout.");
  }
  if (typeof commit !== "string" || !COMMIT_NAME.test(commit)) {
    fail("VEP-COMMIT-INVALID", `--commit must be a hexadecimal commit id of 7 to 64 characters; got ${JSON.stringify(String(commit).slice(0, 80))}.`);
  }
  let sha = "";
  try { sha = git(root, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]); } catch { /* reported as not-local below */ }
  if (!FULL_OBJECT_ID.test(sha)) {
    fail("VEP-COMMIT-NOT-LOCAL", `Commit ${commit} is not a unique local commit object in this repository. Fetch it (git fetch) or name a commit that exists here, then retry.`);
  }
  const target = safeOutPath(root, outPath);
  // Same rule as the checkout run: a replacement attempt never leaves the previous green consumable.
  invalidatePriorOutputs(root, [target]);
  const common = realpathSync(resolve(root, git(root, ["rev-parse", "--git-common-dir"])));
  const container = join(common, "agent-pipeline", "verify", "commit-worktrees", `${sha.slice(0, 12)}-${randomBytes(6).toString("hex")}`);
  const hooks = join(container, "no-hooks");
  let result;
  try {
    mkdirPrivate(common, hooks);
    // An empty hooks directory: a post-checkout hook of the shared repository must not run for this plumbing.
    try { git(root, ["-c", `core.hooksPath=${hooks}`, "worktree", "add", "--detach", "--quiet", commitWorktreePath(root, container), sha], COMMIT_WORKTREE_TIMEOUT_MS); }
    catch { fail("VEP-COMMIT-WORKTREE", `Could not create the temporary worktree for commit ${sha}.`); }
    try { prepareDependencies({ root: commitWorktreePath(root, container), commit: sha }); }
    catch (error) { fail(error.code ?? "VEP-DEPENDENCY-SETUP", error.message ?? "Candidate dependency preparation failed."); }
    const produced = await produceVerifyEvidence({ ...options, rootDir: commitWorktreePath(root, container), commit: null });
    // Hold evidence until the temporary checkout has actually been retired.
    result = { ...produced, outPath: target };
  } catch (error) {
    removeCommitWorktree(root, container); // never masks the run's own error
    throw error;
  }
  if (!removeCommitWorktree(root, container)) {
    fail("VEP-COMMIT-CLEANUP", `Evidence was not published because the temporary worktree <git-common-dir>/agent-pipeline/verify/commit-worktrees/${relative(dirname(container), container)} could not be removed. Remove it with git worktree remove --force on its checkout directory, then git worktree prune.`);
  }
  writeEvidence(root, target, result.evidence);
  return result;
}

/**
 * Invalidate the previous output before a replacement run. An output that is not tracked at HEAD is removed
 * (a stale success is never consumable). An output that IS tracked is left in place -- removing it would
 * make the run's own repository baseline fail on a missing tracked file and, if the run is stopped before
 * it writes, leave a deleted tracked file behind -- and is put back from HEAD if an earlier aborted run
 * deleted it; `writeEvidence` replaces it only on success. A tracked file is bound to an older commit, so
 * it is never a fresh green for this candidate.
 */
function invalidatePriorOutputs(root, targets) {
  for (const target of new Set(targets)) {
    const rel = repoRelative(root, target);
    let tracked = false;
    try { git(root, ["cat-file", "-e", `HEAD:${rel}`]); tracked = true; } catch { /* not tracked at HEAD (or unborn) */ }
    if (!tracked) { rmSync(target, { force: true }); continue; }
    if (!existsSync(target)) git(root, ["checkout", "HEAD", "--", rel]);
  }
}

/**
 * C66 TF3B (ADR-0122 Decision 3, AC-175): the registration, the selection and the suites a Verify run builds, moved out of `produceVerifyEvidence` byte for byte so that the Verify run and the
 * Critic diagnostic's receipt finder (`findReusableProductReceipt`) can never disagree about what a receipt is compared with. `reuseProductSuite` is the opt-in decided by the caller.
 */
export function planVerifyRegistration({ root, mode, base, commit, configuration, file, attempt, reuseProductSuite }) {
  const standardSuites = [
    { name: "baseline-calibration", file, args: [CONSUMER_VERIFY_DISPATCHER, "calibration"] },
    // Manifest semantics include time and external policy data: always recheck.
    { name: "baseline-manifest", file, args: [CONSUMER_VERIFY_DISPATCHER, "manifest", attempt] },
    { name: "baseline-repository", file, args: [CONSUMER_VERIFY_DISPATCHER, "repository-baseline"] },
    { name: "baseline-verify-contract", file, args: [CONSUMER_VERIFY_DISPATCHER, "contract"] },
    // G20-36: the implemented modules are measured against the architecture map in the normal delivery path (not applicable without a map).
    // The dispatcher is the measurement module itself (a URL, not an import edge), so the kernel closure of consumer-verify-check.mjs is unchanged.
    { name: "baseline-architecture", file, args: [new URL("./architecture-boundary-check.mjs", import.meta.url).href, "architecture"] },
    // G20-25: the configured security scanners run in the normal delivery path (not applicable when the project configures no gate).
    // The attempt token makes the scan always re-run: a cached result for an unchanged tree would hide a scanner that is now missing.
    // Its own dispatcher (scripts/security-close-check.mjs), never a branch of the kernel file consumer-verify-check.mjs (GMWKC01).
    { name: "baseline-security", file, args: [SECURITY_CLOSE_DISPATCHER, "security", attempt] },
  ];
  // C31-M7: the reserved id `browser-smoke` runs behind the browser preflight in its own dispatcher; every other id keeps the consumer dispatcher.
  const configuredSuite = (entry) => ({ name: `project-${entry.id}`, file, args: entry.id === BROWSER_SMOKE_ID ? [BROWSER_SMOKE_DISPATCHER, BROWSER_SMOKE_ID] : [CONSUMER_VERIFY_DISPATCHER, "configured-command", entry.id], dependsOn: standardSuites.map((suite) => suite.name) });
  const configuredBaselineSuites = configuration.baseline.map(configuredSuite);
  const configuredAreaSuites = configuration.areas.flatMap((area) => area.commands.map(configuredSuite));
  // C66 WP-9 (S6 change B, S7 change C; PO decision 1 of 2026-11-25). Step 0 (resume-plan.json of a second run on an unchanged candidate) named the drift: the whole-project suite carried the per-call `attempt`
  // token in its arguments (`suite-arguments` is part of its receipt identity, so declared-input-drift every time), and it depends on the two suites that must always be rechecked (manifest, security), which
  // invalidate it as dependency-invalidated even without the token. Only a caller that opts in (the close and the Critic-bound candidate Verify) and a mode that is not release gets a stable identity: the arguments
  // bind the exact verify command, and the suite waits only for the baseline suites that can be reused. Everything else keeps the old behavior; --no-reuse (reuseReceipts false) still reruns everything.
  const alwaysRechecked = new Set(["baseline-manifest", "baseline-security"]);
  const fullSuite = configuration.fullCommand === null ? null : { name: "configured-verify", file, args: [CONSUMER_VERIFY_DISPATCHER, "product", reuseProductSuite ? `command-${createHash("sha256").update(configuration.fullCommand).digest("hex")}` : attempt], dependsOn: standardSuites.filter((suite) => !reuseProductSuite || !alwaysRechecked.has(suite.name)).map((suite) => suite.name) };
  const selectionInput = selectionInputs(root, mode, base, commit);
  const baselineIds = [...standardSuites, ...configuredBaselineSuites].map((suite) => suite.name);
  let registry = [...standardSuites, ...configuredBaselineSuites, ...configuredAreaSuites];
  let areas = configuration.areas.map((area) => ({ id: area.id, paths: area.paths, suites: area.commands.map((entry) => `project-${entry.id}`) }));
  if (mode === "release") {
    registry = [...standardSuites, ...configuredBaselineSuites, ...configuredAreaSuites, fullSuite];
    areas = [{ id: "whole-project", paths: ["**"], suites: registry.map((suite) => suite.name) }];
  } else if (areas.length === 0) {
    if (fullSuite !== null) registry.push(fullSuite);
    areas = [{ id: "whole-project", paths: ["**"], suites: registry.map((suite) => suite.name) }];
  }
  let selection = planVerifySelection({ mode, baseCommit: selectionInput.baseCommit, candidateCommit: commit, changedPaths: selectionInput.changedPaths, registeredSuiteIds: registry.map((suite) => suite.name), policy: { schema: "pipeline.verify-selection.v1", baseline: baselineIds, areas }, forceFullReason: selectionInput.forceFullReason });
  if (selection.execution === "full" && fullSuite !== null && !registry.some((suite) => suite.name === fullSuite.name)) {
    const fallbackReason = selection.fallbackReason;
    registry = [...standardSuites, ...configuredBaselineSuites, ...configuredAreaSuites, fullSuite];
    selection = planVerifySelection({ mode, baseCommit: selectionInput.baseCommit, candidateCommit: commit, changedPaths: selectionInput.changedPaths, registeredSuiteIds: registry.map((suite) => suite.name), policy: { schema: "pipeline.verify-selection.v1", baseline: baselineIds, areas }, forceFullReason: fallbackReason });
  }
  const selected = new Set(selection.selectedSuiteIds);
  const suites = registry.filter((suite) => selected.has(suite.name));
  return { standardSuites, fullSuite, selection, suites };
}

/** The policy inputs a Verify run hands to the journal: the consumer policy plus the digest of the selection it ran. Used by the run itself and by the receipt finder. */
export function verifyRunPolicyInputs(policyInputs, selection) { return { ...policyInputs, selectionSha256: selection.selectionSha256 }; }
/** Restates the one policy line of `runVerifyJournal` (verify-journal.mjs); the producer test pins it against the policySha256 a real run recorded. */
export function verifyRunPolicySha256(policyInputs) { return digestJson({ schema: "pipeline.verify-policy.v1", maxLogBytes: MAX_LOG_BYTES, policyInputs }); }

/**
 * C66 TF3B (ADR-0122 Decision 3, AC-175): the whole-project receipt a Critic diagnostic may be derived from. It is the `configured-verify` receipt of a `--reuse-product` candidate-mode Verify (the close's
 * and the Critic-bound candidate Verify's call shape: base from the default) of EXACTLY this commit, tree and verify command, found by the one drift rule (`planVerifyResume`) over the registration and
 * policy a Verify run builds (`planVerifyRegistration`, `verifyRunPolicySha256`) and the one receipt reader (`loadVerifyResumeArtifacts`). The calibrated verify command must equal the diagnostic
 * argv joined by single spaces, without normalisation. Returns { receipt, logBytes, receiptSha256 } for a passing receipt with an untruncated log whose hash matches, otherwise null; never throws and
 * writes nothing.
 */
export function findReusableProductReceipt({ root, commit, tree, command, allowFollowers = false }) {
  try {
    if (typeof root !== "string" || !Array.isArray(command) || command.length === 0 || command.some((part) => typeof part !== "string")) return null;
    const repo = resolve(root);
    // C72 W1-C (B26): with `allowFollowers` the checked-out HEAD may be a descendant of the candidate (the Critic diagnostic of a delta round is produced after the evidence-only commits of the previous round). The
    // receipt stays bound to exactly `commit` and `tree` (receipt.candidate is compared below, and `tree` must be the tree of `commit`); that every commit between is evidence-only is the CALLER's check
    // (the lib producer re-checks it before it trusts the receipt). Without the flag the exact-HEAD rule is unchanged.
    // The Verify run of the candidate took its default base from HEAD^1 while HEAD was the candidate; behind followers that default would name another commit, so the base is the candidate's own parent (the same commit).
    let base = null;
    if (allowFollowers === true) {
      if (git(repo, ["rev-parse", `${commit}^{tree}`]) !== tree) return null;
      if (git(repo, ["rev-parse", "HEAD"]) !== commit) { git(repo, ["merge-base", "--is-ancestor", commit, "HEAD"]); base = `${commit}^1`; } // a commit that is no ancestor of HEAD makes git fail: null below
    } else if (git(repo, ["rev-parse", "HEAD"]) !== commit || git(repo, ["rev-parse", "HEAD^{tree}"]) !== tree) return null;
    const configuration = readConsumerVerifyConfiguration(repo);
    if (configuration.fullCommand === null || configuration.fullCommand !== command.join(" ")) return null;
    const planned = planVerifyRegistration({ root: repo, mode: "candidate", base, commit, configuration, file: assertConsumerVerifyAdapter(repo), attempt: "0".repeat(32), reuseProductSuite: true });
    const name = planned.fullSuite.name;
    const wanted = new Set([name, ...planned.fullSuite.dependsOn]);
    const registrations = compileVerifySuites({ repoRoot: repo, suites: planned.suites.filter((suite) => wanted.has(suite.name)), candidateTree: tree });
    const runsRoot = join(resolve(repo, git(repo, ["rev-parse", "--git-common-dir"])), "agent-pipeline", "verify", "runs");
    const runId = "diagnostic-receipt-lookup";
    const prior = loadVerifyResumeArtifacts({ runsRoot, currentRunId: runId, suites: registrations });
    const plan = planVerifyResume({ runId, candidate: { commit, tree }, suites: registrations, receipts: prior.receipts, logs: prior.logs, policySha256: verifyRunPolicySha256(verifyRunPolicyInputs(consumerVerifyPolicy(repo), planned.selection)), allowCrossCandidateReuse: false, reuseReceipts: true });
    const receipt = prior.receipts[name];
    if (!plan.reusable.includes(name) || receipt?.exitCode !== 0 || receipt.log?.truncated !== false || receipt.candidate?.commit !== commit || receipt.candidate?.tree !== tree) return null;
    const logBytes = readPrivateBytes(join(runsRoot, receipt.runId, ...receipt.log.path.split("/")));
    if (logBytes === null || logBytes.length !== receipt.log.byteLength || createHash("sha256").update(logBytes).digest("hex") !== receipt.log.fileSha256) return null;
    return { receipt, logBytes, receiptSha256: receipt.receiptSha256 };
  } catch { return null; }
}

const CLOSE_METADATA_REUSE_SPEC_RE = /^specs\/[a-z][a-z0-9-]{2,63}\/(?:evidence\/|lifecycle\.json$|acceptance\.md$|result\.md$)/u;
function isTriageOrCloseMetadataPath(p) {
  return p === "project/security-triage-receipts.json"
    || p === "project/pipeline-state.json"
    || p === ".claude/pipeline-state.json"
    || p === "docs/state.md"
    || p === "telemetry/costs.md"
    || p.startsWith("backlog/")
    || p.startsWith("audit-bundles/")
    || CLOSE_METADATA_REUSE_SPEC_RE.test(p);
}

export function resolveTriageOnlyReuseAncestors(root, startedCommit, policySha256ForCommit, maxHops = 4) {
  const ancestors = [];
  let cursor = startedCommit;
  const boundedHops = Number.isInteger(maxHops) && maxHops > 0 ? Math.min(maxHops, 8) : 4;
  for (let hop = 0; hop < boundedHops; hop += 1) {
    try {
      const parentCommit = git(root, ["rev-parse", "--verify", `${cursor}~1`]);
      const changed = git(root, ["diff", "--name-only", "-z", `${parentCommit}..${cursor}`, "--"]).split("\0").filter(Boolean);
      if (changed.length === 0 || !changed.every(isTriageOrCloseMetadataPath)) break;
      const parentTree = git(root, ["rev-parse", "--verify", `${parentCommit}^{tree}`]);
      const rawPolicy = typeof policySha256ForCommit === "function" ? policySha256ForCommit(parentCommit) : null;
      const policySha256List = Array.isArray(rawPolicy) ? [...new Set(rawPolicy.filter((v) => typeof v === "string" && v.length > 0))] : [];
      const policySha256 = typeof rawPolicy === "string" ? rawPolicy : (policySha256List[0] ?? null);
      ancestors.push({ commit: parentCommit, tree: parentTree, policySha256, ...(policySha256List.length > 1 ? { policySha256List } : {}) });
      cursor = parentCommit;
    } catch { break; }
  }
  return ancestors;
}

export function resolveTriageOnlyReuseAncestor(root, startedCommit, policySha256ForCommit) {
  return resolveTriageOnlyReuseAncestors(root, startedCommit, policySha256ForCommit, 1)[0] ?? null;
}

/**
 * Run the project's configured verify command and, only on an honest pass,
 * write `pipeline.verify-evidence.v0` bound to the exact commit and tree that
 * was verified. Never creates history, never invents a command.
 * With `commit`, the same run is made for that earlier commit in a temporary
 * worktree and the shared checkout stays untouched (see
 * `produceVerifyEvidenceForCommit`).
 */
export async function produceVerifyEvidence({ rootDir = process.cwd(), outPath = VERIFY_EVIDENCE_DEFAULT_PATH, eventOutPath = null, mode = "candidate", base = null, reuseReceipts = true, reuseProduct = false, criticPacketId = null, criticReverifyReceiptId = null, criticEvidenceFeatureId = null, commit = null, assessPushHookBackstop = realAssessPushHookBackstop, prepareDependencies = prepareCommitWorktreeDependencies }) {
  const root = resolve(rootDir);
  if (commit !== null) {
    return await produceVerifyEvidenceForCommit({ root, commit, outPath, eventOutPath, mode, base, reuseReceipts, reuseProduct, criticPacketId, criticReverifyReceiptId, criticEvidenceFeatureId, assessPushHookBackstop, prepareDependencies });
  }
  if (criticEvidenceFeatureId !== null && (criticPacketId === null || !["candidate", "release"].includes(mode))) {
    fail("VEP-CRITIC-CARRY-INPUT", "Evidence-only carry-forward requires a Critic-bound candidate or release Verify.");
  }
  // Release/push evidence is used to clear the push boundary. Do not mint it
  // while a manifest-declared blocking gate lacks its git-level backstop.
  if (mode === "release" || mode === "push") {
    const backstop = assessPushHookBackstop(root);
    if (backstop.blocking && !backstop.backed) fail("VEP-UNBACKED_GATE", `${backstop.message} ${backstop.remedy}`);
  }
  const target = safeOutPath(root, outPath);
  const canonicalTarget = safeOutPath(root, VERIFY_EVIDENCE_DEFAULT_PATH);
  discardConsumedUntrackedResumeHint(root);
  let eventPlan = null;
  let configuration;
  let started;
  let startedAt;
  let file;
  let policyInputs;
  if (eventOutPath !== null) {
    eventPlan = preflightGovernanceVerificationActionOutput({ rootDir: root, eventOutPath });
    const collides = [target, canonicalTarget].some((sourceTarget) => eventPlan.target === sourceTarget
      || eventPlan.target.startsWith(`${sourceTarget}${sep}`) || sourceTarget.startsWith(`${eventPlan.target}${sep}`));
    if (collides) fail("VEP-EVENT-PATH", "Action event output must be separate from Verify evidence outputs.");
    // With an event request, both target and source are preflighted before the
    // replacement run invalidates prior public evidence.
    try { configuration = readConsumerVerifyConfiguration(root); }
    catch (error) { fail("VEP-CALIBRATION", error.message); }
    if (configuration.fullCommand === null) fail("VEP-NO-COMMAND", noVerifyCommandMessage(mode));
    started = candidateIdentity(root, runOutputs(root, target, canonicalTarget));
    startedAt = new Date().toISOString();
    if (started.status !== "clean") {
      const suffix = started.dirtyPaths?.length > 0 ? ` (dirty paths: ${started.dirtyPaths.join(", ")})` : "";
      fail("VEP-EVENT-SOURCE", `Action event output requires a clean exact candidate before source execution${suffix}.`);
    }
    file = assertConsumerVerifyAdapter(root);
    policyInputs = consumerVerifyPolicy(root);
  }
  // A release Verify-only rerun validates its prior public evidence before it
  // is removed. Other modes retain the historic eager invalidation behavior.
  started ??= candidateIdentity(root, runOutputs(root, target, canonicalTarget));
  startedAt ??= new Date().toISOString();
  if (configuration === undefined) {
    try { configuration = readConsumerVerifyConfiguration(root); }
    catch (error) { fail("VEP-CALIBRATION", error.message); }
    if (configuration.fullCommand === null) fail("VEP-NO-COMMAND", noVerifyCommandMessage(mode));
  }
  const governedCritic = (mode === "release" || (mode === "candidate"
    && (criticPacketId !== null || criticReverifyReceiptId !== null))) && started.status === "clean"
    ? preflightGovernedCriticAdmission({ root, mode, candidate: { commit: started.commit, tree: started.tree }, criticPacketId, criticReverifyReceiptId, criticEvidenceFeatureId })
    : null;
  // Invalidate prior success before configuration, candidate checks or execution.
  // An interrupted replacement attempt must never leave consumable stale green.
  invalidatePriorOutputs(root, [target, canonicalTarget]);
  if (configuration === undefined) {
    try { configuration = readConsumerVerifyConfiguration(root); }
    catch (error) { fail("VEP-CALIBRATION", error.message); }
  }
  const { fullCommand: command, project, projectIdentity } = configuration;
  if (command === null) fail("VEP-NO-COMMAND", noVerifyCommandMessage(mode));
  try {
    const uncoveredAdvisory = uncoveredTestFilesWarning(command, root);
    if (uncoveredAdvisory !== null) process.stderr.write(`${uncoveredAdvisory.warning}\n`);
  } catch { /* advisory warning never blocks Verify */ }
  started ??= candidateIdentity(root, runOutputs(root, target, canonicalTarget));
  startedAt ??= new Date().toISOString();
  const rigorObservations = readRigorVerifyObservation(root);

  if (started.status === "dirty") {
    // Same convention as this repository's own verify entry point: the dirty
    // rejection is recorded explicitly rather than silently producing nothing.
    const dirtyPaths = started.dirtyPaths ?? [];
    const untrackedPaths = started.untrackedPaths ?? [];
    const untrackedSet = new Set(untrackedPaths);
    const modifiedPaths = dirtyPaths.filter((path) => !untrackedSet.has(path));
    const parts = [];
    if (untrackedPaths.length > 0) {
      const more = started.untrackedPathCount > untrackedPaths.length ? `, ... (+${started.untrackedPathCount - untrackedPaths.length} more)` : "";
      parts.push(`untracked (${started.untrackedPathCount}): ${untrackedPaths.join(", ")}${more}`);
    }
    if (modifiedPaths.length > 0) {
      const more = started.dirtyPathCount > dirtyPaths.length ? ", ..." : "";
      parts.push(`modified/staged: ${modifiedPaths.join(", ")}${more}`);
    }
    const diagnosticSummary = parts.length > 0
      ? `Working tree is dirty before Verify; non-exempt ${parts.join("; ")}. Commit, move, or ignore untracked/modified paths before running candidate Verify.`
      : "Working tree is dirty before Verify; commit, move, or stash uncommitted changes before running candidate Verify.";
    const evidence = {
      schema: VERIFY_EVIDENCE_SCHEMA,
      project,
      projectIdentity,
      command,
      commit: started.commit,
      tree: started.tree,
      candidate: { commit: started.commit, tree: started.tree },
      startedAt,
      finishedAt: new Date().toISOString(),
      steps: [{ name: "candidate-preflight", exitCode: 1 }],
      dirtyPaths,
      untrackedPaths,
      diagnosticSummary,
      rigorObservations,
      exitCode: 1,
    };
    writeEvidence(root, target, evidence);
    return { status: "dirty", evidence, outPath: target, dirtyPaths, untrackedPaths, diagnosticSummary };
  }

  file ??= assertConsumerVerifyAdapter(root);
  policyInputs ??= consumerVerifyPolicy(root);
  const attempt = randomBytes(16).toString("hex");
  const allowProductReuse = reuseProduct === true && reuseReceipts === true
    && (mode === "candidate" || mode === "push" || (mode === "release" && criticEvidenceFeatureId !== null));
  const { selection, suites } = planVerifyRegistration({ root, mode, base, commit: started.commit, configuration, file, attempt, reuseProductSuite: allowProductReuse });
  const policyInputsForCommit = (targetCommit) => {
    if (targetCommit === started.commit || !Array.isArray(policyInputs?.authorityInputs)) return policyInputs;
    const blobAt = (rel) => {
      const out = spawnSync("git", ["-C", root, "cat-file", "blob", `${targetCommit}:${rel}`], { shell: false, windowsHide: true, timeout: 5000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
      return out.status === 0 && Buffer.isBuffer(out.stdout) ? createHash("sha256").update(out.stdout).digest("hex") : null;
    };
    return {
      ...policyInputs,
      authorityInputs: policyInputs.authorityInputs.map((entry) => {
        if (entry?.kind !== "state") return entry;
        const proj = blobAt("project/pipeline-state.json");
        if (proj !== null) return { ...entry, path: "project/pipeline-state.json", sha256: proj };
        const claude = blobAt(".claude/pipeline-state.json");
        if (claude !== null) return { ...entry, path: ".claude/pipeline-state.json", sha256: claude };
        return { ...entry, sha256: null };
      }),
    };
  };
  const policyListForCommit = (targetCommit) => {
    const targetBase = base ?? resolveCommit(root, `${targetCommit}^1`);
    const targetPolicyInputs = policyInputsForCommit(targetCommit);
    const modes = mode === "candidate" ? ["candidate"] : [mode, "candidate"];
    return [...new Set(modes.map((m) => {
      const planned = planVerifyRegistration({ root, mode: m, base: targetBase, commit: targetCommit, configuration, file, attempt, reuseProductSuite: true });
      return verifyRunPolicySha256(verifyRunPolicyInputs(targetPolicyInputs, planned.selection));
    }))];
  };
  const triageOnlyReuseAncestor = allowProductReuse
    ? [
        ...(mode !== "candidate" ? [{ commit: started.commit, tree: started.tree, policySha256: policyListForCommit(started.commit)[1] ?? null, policySha256List: policyListForCommit(started.commit) }] : []),
        ...resolveTriageOnlyReuseAncestors(root, started.commit, policyListForCommit, 4),
      ]
    : null;
  // ALFRED-RDY-20261005 (PO decision "Readiness root fix", 2026-10-05): this producer is a tool run,
  // not a session. It records its cleanup duty in a private Verify run record (PID + process start
  // evidence) instead of starting a session descriptor and a cleanup manifest, so a killed run can
  // never lock a later session's readiness; the next Verify run settles its stale record unsigned.
  let registration = null;
  let run;
  try {
    run = await runVerifyJournal({
      repoRoot: root,
      gitCommonDir: resolve(root, git(root, ["rev-parse", "--git-common-dir"])),
      candidate: { commit: started.commit, tree: started.tree },
      suites, policyInputs: verifyRunPolicyInputs(policyInputs, selection), allowCrossCandidateReuse: selection.execution === "impacted", reuseReceipts, triageOnlyReuseAncestor,
      registerRun({ runId, runPath }) {
        // runPath is <git-common-dir>/agent-pipeline/verify/runs/<runId>
        const gitCommonDir = dirname(dirname(dirname(dirname(runPath))));
        const resourceId = `consumer-${attempt}`;
        verifyWindowsRegisterCommon(gitCommonDir);
        const written = registerVerifyRunRecord({ gitCommonDir, runId, runPath, processStartId: defaultProcessStartIdentity(process.pid), ensureDirectory: ensureVerifyRunRecordsDirectory });
        registration = { gitCommonDir, runId };
        return sealVerifyCleanupRegistration({ status: "registered", runId, runPath, sessionId: `verify-run-${runId.slice(0, 40)}`, descriptorSha256: written.recordSha256, resourceId, registeredAt: new Date().toISOString() });
      },
    });
  } finally {
    // Every exit path settles the record: an unsealed run directory is drained, a sealed one is
    // retained evidence. A settle failure after a thrown run never masks that run's own error (the
    // stale record is then settled by the next Verify run).
    if (registration !== null && !(run === undefined)) {
      try { settleVerifyRunRecord(registration); }
      catch (error) { fail("VEP-CLEANUP-FAILED", `Completed Verify run could not be retired safely: ${error?.code ?? error?.message ?? error}`); }
    } else if (registration !== null) {
      try { settleVerifyRunRecord(registration); } catch { /* the next Verify run settles the stale record */ }
    }
  }
  const failures = run.terminal.status === "passed" ? null : summarizeVerifyFailures(run);
  let terminalSource = run.terminal;
  let terminalReadbackFailure = null;
  if (eventPlan !== null) {
    try { terminalSource = JSON.parse(readFileSync(join(run.runDir, "terminal.json"), "utf8")); }
    catch { terminalReadbackFailure = "Terminal Verify evidence could not be read back after persistence."; }
    if (terminalReadbackFailure === null && JSON.stringify(terminalSource) !== JSON.stringify(run.terminal)) {
      terminalReadbackFailure = "Terminal Verify evidence readback did not match the completed run.";
    }
  }
  if (terminalReadbackFailure !== null) fail("VEP-SOURCE-READBACK", terminalReadbackFailure);
  if (run.terminal.status !== "passed" && eventPlan === null) {
    fail("VEP-VERIFY-FAILED", `Required consumer Verify checks failed; no success evidence was written. Private diagnostic run: ${run.runId}. Failed checks: ${JSON.stringify(failures)}`);
  }
  const rigorReadback = readRigorVerifyObservation(root);
  if (JSON.stringify(rigorReadback) !== JSON.stringify(rigorObservations)) fail("VEP-RIGOR-DRIFT", "Report-only floor history changed during Verify; no success evidence was written.");
  let identityReadback;
  try { identityReadback = readConsumerVerifyConfiguration(root).projectIdentity; }
  catch { fail("VEP-DRIFT", "Project calibration identity changed during Verify."); }
  if (JSON.stringify(identityReadback) !== JSON.stringify(projectIdentity)) fail("VEP-DRIFT", "Project calibration identity changed during Verify.");
  if (JSON.stringify(consumerVerifyPolicy(root)) !== JSON.stringify(policyInputs)) fail("VEP-DRIFT", "Installed implementation or declared inputs changed during Verify.");

  const finished = candidateIdentity(root, runOutputs(root, target, canonicalTarget));
  if (finished.status !== "clean" || finished.commit !== started.commit || finished.tree !== started.tree) {
    fail("VEP-DRIFT", "The candidate commit or tree changed while the verify command ran -- no evidence was written.");
  }

  const actionEvent = eventPlan === null ? null : buildGovernanceVerificationAction({
    schema: GOVERNANCE_VERIFICATION_TERMINAL_SCHEMA,
    terminalEvidenceSha256: terminalSource.terminalSha256,
    outcome: terminalSource.status,
    candidate: terminalSource.candidate,
    featureId: { state: "not-applicable" },
    sessionId: { state: "not-applicable" },
  });

  if (run.terminal.status !== "passed") {
    try {
      const eventWrite = writeGovernanceVerificationAction({ rootDir: root, eventOutPath: eventPlan.eventOutPath, event: actionEvent });
      return { status: "failed", evidence: null, outPath: target, actionEvent, eventOutPath: eventWrite.outPath };
    } catch {
      return {
        status: "source-complete/event-unavailable", sourceStatus: "failed", evidence: null, outPath: target,
        actionEvent, eventRetry: buildGovernanceVerificationRetry({ eventOutPath: eventPlan.eventOutPath, event: actionEvent }),
      };
    }
  }

  // CGF-08: printed beside the evidence (the return value and the CLI output), never inside it: the evidence shape stays closed.
  const architectureProjection = architectureProjectionForRun(root, run, started.commit);
  const evidence = {
    schema: VERIFY_EVIDENCE_SCHEMA,
    project,
    projectIdentity,
    command,
    commit: started.commit,
    tree: started.tree,
    candidate: { commit: started.commit, tree: started.tree },
    startedAt,
    finishedAt: new Date().toISOString(),
    steps: run.steps,
    verifyRun: createPublicVerifyRunEvidence({
      runId: run.runId, policySha256: run.policySha256,
      resumePlanSha256: run.plan.planSha256, terminalSha256: run.terminal.terminalSha256,
      registeredSuiteCount: suites.length, terminalReceiptCount: run.terminal.receipts.length,
      terminalStatus: run.terminal.status,
      receiptReuse: reuseReceipts ? "allowed" : "disabled",
    }),
    selection,
    coverage: "project-calibrated",
    rigorObservations,
    exitCode: 0,
  };
  writeEvidence(root, target, evidence);
  // A critic packet is optional for ordinary Verify consumers.  The governed
  // close lane supplies one and therefore gains a private, revalidated receipt
  // rather than relying on a caller-provided green status object.
  let criticLifecycle = null;
  const lifecyclePacketId = governedCritic?.criticPacketId ?? criticPacketId;
  if (lifecyclePacketId !== null) {
    try {
      criticLifecycle = recordCriticVerifyLifecycle({
        repoRoot: governedCritic?.featureId === null || governedCritic?.featureId === undefined ? null : root,
        featureId: governedCritic?.featureId ?? null,
        gitCommonDir: resolve(root, git(root, ["rev-parse", "--git-common-dir"])),
        criticPacketId: lifecyclePacketId,
        candidate: evidence.candidate,
        evidencePath: relative(root, target).replaceAll("\\", "/"),
        evidence,
      }, loadResidualAcceptanceDepsForPacket({ gitCommonDir: resolve(root, git(root, ["rev-parse", "--git-common-dir"])),
        projectDir: root, criticPacketId: lifecyclePacketId }) ?? {});
    } catch (error) {
      fail(error?.code ?? "VEP-CRITIC-LIFECYCLE", error?.message ?? "Critic/Verify lifecycle receipt could not be persisted.");
    }
  }
  if (eventPlan === null) return { status: "passed", evidence, outPath: target, architectureProjection, ...(criticLifecycle === null ? {} : { criticLifecycle }) };
  // The event follows source persistence and a physical source readback.
  let observed;
  try { observed = JSON.parse(readFileSync(target, "utf8")); } catch { fail("VEP-SOURCE-READBACK", "Verify evidence could not be read back after persistence."); }
  if (JSON.stringify(observed) !== JSON.stringify(evidence)) fail("VEP-SOURCE-READBACK", "Verify evidence readback did not match the terminal source.");
  try {
    const eventWrite = writeGovernanceVerificationAction({ rootDir: root, eventOutPath: eventPlan.eventOutPath, event: actionEvent });
    return { status: "passed", evidence, outPath: target, architectureProjection, actionEvent, eventOutPath: eventWrite.outPath, ...(criticLifecycle === null ? {} : { criticLifecycle }) };
  } catch {
    return {
      status: "source-complete/event-unavailable", sourceStatus: "passed", evidence, outPath: target, architectureProjection,
      actionEvent, eventRetry: buildGovernanceVerificationRetry({ eventOutPath: eventPlan.eventOutPath, event: actionEvent }), ...(criticLifecycle === null ? {} : { criticLifecycle }),
    };
  }
}

function parseArgs(argv) {
  const value = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--prepare") { value.prepare = true; continue; }
    if (flag === "--no-reuse") { value.reuseReceipts = false; continue; }
    if (flag === "--reuse-product") { value.reuseProduct = true; continue; }
    if (!["--root", "--out", "--event-out", "--mode", "--base", "--commit", "--critic-packet-id", "--critic-reverify-receipt-id", "--critic-evidence-feature-id"].includes(flag)) fail("VEP-USAGE", `Unknown option: ${flag}`);
    const next = argv[++index];
    if (!flag?.startsWith("--") || next === undefined || next.startsWith("--")) {
      fail("VEP-USAGE", "Usage: verify-evidence-producer.mjs [--out <repo-relative path>] [--root <repo>]");
    }
    value[flag] = next;
  }
  const mode = value["--mode"] ?? "candidate";
  if (!["work", "critic", "push", "candidate", "release"].includes(mode)) fail("VEP-USAGE", `Unknown Verify mode: ${mode}`);
  return { prepare: value.prepare === true, rootDir: value["--root"] ?? process.cwd(), outPath: value["--out"] ?? VERIFY_EVIDENCE_DEFAULT_PATH, eventOutPath: value["--event-out"] ?? null, mode, base: value["--base"] ?? null, commit: value["--commit"] ?? null, reuseReceipts: value.reuseReceipts !== false, reuseProduct: value.reuseProduct === true, criticPacketId: value["--critic-packet-id"] ?? null, criticReverifyReceiptId: value["--critic-reverify-receipt-id"] ?? null, criticEvidenceFeatureId: value["--critic-evidence-feature-id"] ?? null };
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === "--help") {
    process.stdout.write(`${CLI_HELP}\n`);
  } else try {
    const args = parseArgs(argv);
    const result = args.prepare ? prepareConsumerVerify(args) : await produceVerifyEvidence(args);
    // CGF-08: the architecture projection (when this run produced one) is printed beside the evidence fields, from the same reader as the bootstrap.
    const projection = result.architectureProjection === undefined ? {} : { architectureProjection: result.architectureProjection };
    const output = result.actionEvent === undefined
      ? { status: result.status, outPath: result.outPath, ...result.evidence, ...projection }
      : { status: result.status, sourceStatus: result.sourceStatus, outPath: result.outPath, eventOutPath: result.eventOutPath, ...result.evidence, ...projection, actionEvent: result.actionEvent, eventRetry: result.eventRetry };
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    if (result.status === "dirty") process.exitCode = 1;
    if (["failed", "source-complete/event-unavailable"].includes(result.status)) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(formatVerifyEvidenceFailure(error));
    process.exitCode = 2;
  }
}

/**
 * Q10: the one-line failure text. A native Windows authority refusal (WIN-AUTH-OPEN and its siblings) used to print only
 * the bare code; it now also names the exact folder, the preview that changes nothing and the apply command the operator runs.
 * The platform and the description are injected; a failing description never changes the line.
 */
export function formatVerifyEvidenceFailure(error, { platform = process.platform, describe = describeWindowsAuthorityRefusal, rootDir = process.cwd() } = {}) {
  const code = error instanceof VerifyEvidenceError ? error.code : "VEP-ERROR";
  const reason = typeof error?.reason === "string" ? error.reason : error?.message;
  let extra = "";
  try {
    // In a Git worktree `.git` is a pointer file: the private state lives under the Git common directory (C68 S1).
    const dotGit = join(resolve(rootDir), ".git");
    const gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(rootDir) ?? dotGit) : dotGit;
    extra = String(describe({ reason, platform, projectRoot: resolve(rootDir), pluginRoot: resolve(dirname(fileURLToPath(import.meta.url)), ".."), privateRoot: join(gitDir, "agent-pipeline") }) ?? "").trim();
  } catch { extra = ""; }
  return `verify-evidence-producer: ${code}: ${error?.message}${extra === "" ? "" : ` ${extra}`}\n`;
}
