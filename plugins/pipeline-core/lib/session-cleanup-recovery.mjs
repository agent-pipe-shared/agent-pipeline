// SPDX-License-Identifier: SUL-1.0

import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync, fsyncSync as sdcFsync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, dirname, join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { loadSessionDescriptor, inspectSignedDescriptorCustodyInputs, inspectSignedDescriptorCustodyRepository, inspectSessionOwnerRuntime, withSignedDescriptorCustodyManifestLock } from "./worktree-lifecycle.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { hasExpectedSpawnStatus } from "./successful-spawn.mjs";
import { canonical as sdcCanonical, createPoApprovalIntent as sdcCreateIntent, verifyPoApprovalProof as sdcVerifyProof } from "./po-approval-proof.mjs";
import { SHA256, backupBeforeMutation, backupOnboardingPrivateState, externalRetirementManifestPath, isObject, recoveryJournalPaths, safePrivateFile, securePrivateDirectory } from "./session-cleanup-recovery-support-1.mjs";
import { readWorktreeGitdirTarget, spawnWorktreeListPorcelain } from "./session-cleanup-recovery-support-3.mjs";

export { ORPHAN_ARCHIVE_APPLY_SCHEMA, ORPHAN_ARCHIVE_PLAN_SCHEMA, SESSION_CLEANUP_RECOVERY_APPLY_SCHEMA, SESSION_CLEANUP_RECOVERY_PLAN_SCHEMA, SessionCleanupRecoveryError, resolveRunnerHostPid } from "./session-cleanup-recovery-support-1.mjs";
export { SCRATCH_DESCRIPTOR_SCHEMA, applyOrphanDescriptorArchive, planOrphanDescriptorArchive, planSessionCleanupRecovery } from "./session-cleanup-recovery-support-2.mjs";
export { applySessionCleanupRecovery, bindScratchDescriptor, inspectScratchBinding, planOrphanScratchRetirement, planOrphanWorktreeDirectories, releaseScratchDescriptor, retireOrphanScratchDescriptors, retireOrphanWorktreeDirectories } from "./session-cleanup-recovery-support-3.mjs";

export const REGISTERED_WORKTREE_RETIREMENT_PLAN_SCHEMA = "pipeline.registered-worktree-retirement-plan.v1";

const HEAD_SHA_SHAPE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu;

/**
 * Parses `git worktree list --porcelain` stdout into one record per worktree block (blocks are
 * blank-line separated per git-worktree(1)). Pure text parsing -- never resolves a path or
 * spawns anything -- kept separate from spawnWorktreeListPorcelain so a test can feed it captured
 * porcelain text directly. A block with no recognizable `worktree <path>` header line is dropped
 * rather than guessed at.
 */
function parseWorktreeListPorcelain(stdout) {
  const entries = [];
  for (const block of stdout.split("\n\n")) {
    const lines = block.split("\n").filter((line) => line !== "");
    if (lines.length === 0 || !lines[0].startsWith("worktree ")) continue;
    const rawPath = lines[0].slice("worktree ".length).trim();
    if (rawPath === "") continue;
    let headSha = null;
    let locked = false;
    for (const line of lines.slice(1)) {
      if (line.startsWith("HEAD ")) headSha = line.slice("HEAD ".length).trim();
      else if (line === "locked" || line.startsWith("locked ")) locked = true;
    }
    entries.push({ rawPath, headSha, locked });
  }
  return entries;
}

/**
 * Read-only: the repository's own main-worktree path (`git rev-parse --show-toplevel`, run from
 * `root`), resolved through realpathSync. `null` on any command failure -- callers MUST fail
 * closed, exactly like spawnWorktreeListPorcelain's own null contract. Used to identify the main
 * worktree by DIRECT comparison against every candidate's own resolved path, rather than by
 * trusting `git worktree list --porcelain`'s documented main-worktree-first ordering --
 * misidentifying the main worktree here is the one mistake this module cannot afford.
 */
function resolveMainWorktreePath(root, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0]) || typeof result.stdout !== "string") return null;
  const raw = result.stdout.trim();
  if (raw === "") return null;
  try { return realpathSync(raw); } catch { return null; }
}

/**
 * Read-only: the repository's own TRUE primary checkout root -- derived from `git rev-parse
 * --path-format=absolute --git-common-dir`'s parent directory, mirroring
 * `worktree-lifecycle.mjs`'s `discoverRepository()` (`primaryRoot =
 * assertExistingDirectoryPhysical(dirname(commonDir), "primary checkout")`) -- NOT from
 * `resolveMainWorktreePath` above, which is `--show-toplevel` run against `root` and therefore
 * reports whichever worktree the CURRENT PROCESS happens to be running from.
 *
 * CORRECTED 2026-09-05 (NVA-B-WTLIVE-3, T1 Critic finding, major): `--git-common-dir` is shared by
 * every linked worktree of the same repository and always points at the ONE `.git` directory the
 * primary checkout physically owns, so its parent is stable no matter which worktree this process
 * happens to be running inside. `isUnderPipelineOwnedWorktreePrefix`'s allowlist anchor MUST use
 * this function, never `resolveMainWorktreePath`'s result -- a prior version of this module
 * resolved the allowlist against `resolveMainWorktreePath` and silently degraded to a no-op
 * (nothing under `branch/`-relative-to-the-linked-worktree ever matched the real `branch/`-
 * relative-to-the-primary-root prefix) whenever the unattended bootstrap sweep ran from inside a
 * linked worktree.
 *
 * `null` on any command failure or unsafe/aliased path (mirroring
 * `worktree-lifecycle.mjs`'s own `assertExistingDirectoryPhysical` checks: must exist, must be a
 * real directory, must not be a symlink, must not be a `.git` directory itself, and its physical
 * (realpath) form must equal the resolved candidate) -- callers MUST fail closed, exactly like
 * `resolveMainWorktreePath`'s own contract.
 */
function resolvePrimaryCheckoutRoot(root, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0]) || typeof result.stdout !== "string") return null;
  const raw = result.stdout.trim();
  if (raw === "") return null;
  let commonDir;
  try { commonDir = realpathSync(raw); } catch { return null; }
  let commonInfo;
  try { commonInfo = lstatSync(commonDir); } catch { return null; }
  if (!commonInfo.isDirectory() || commonInfo.isSymbolicLink() || basename(commonDir) !== ".git") return null;
  const candidate = dirname(commonDir);
  let candidateInfo;
  try { candidateInfo = lstatSync(candidate); } catch { return null; }
  if (!candidateInfo.isDirectory() || candidateInfo.isSymbolicLink()) return null;
  let primaryRoot;
  try { primaryRoot = realpathSync(candidate); } catch { return null; }
  return primaryRoot === candidate ? primaryRoot : null;
}

/**
 * Read-only: the realpath of the directory the CURRENT PROCESS is actually running from --
 * `deps.cwdFn` (default `process.cwd`) resolved through `realpathSync`. Used only by the new,
 * explicit "never retire the worktree the sweep is currently running from" safety condition in
 * `evaluateWorktreeCandidate` below (NVA-B-WTLIVE-3): once the allowlist anchor above is corrected
 * to the TRUE primary checkout, the session's own actively-running worktree is no longer protected
 * by the accident of `resolveMainWorktreePath` mislabeling it "main" when it happens to sit under
 * an allowlisted prefix (e.g. `branch/`). This condition is independent of, and additive to, that
 * pre-existing (and separately known-imperfect, F3, out of scope here) main-worktree check.
 * `null` on any failure -- callers MUST fail closed (an undeterminable "am I running from here?"
 * answer is never treated as "no, safe to retire").
 */
function resolveRunningWorktreePath(deps) {
  const cwdFn = deps.cwdFn ?? (() => process.cwd());
  try { return realpathSync(cwdFn()); } catch { return null; }
}

/**
 * Read-only: `git status --porcelain` output for the worktree at `worktreePath`, or `null` on
 * any command failure (fail-closed: an unreadable status is never treated as "clean").
 */
function spawnWorktreeStatusPorcelain(worktreePath, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["status", "--porcelain"], {
    cwd: worktreePath,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0]) || typeof result.stdout !== "string") return null;
  return result.stdout;
}

/**
 * Read-only: whether `headSha` is contained in (an ancestor of, or equal to) at least one LOCAL
 * branch tip -- `git branch --contains` is exactly this relation by definition (git-branch(1)).
 * `null` on any command failure (fail-closed: an unreadable answer is never treated as "yes").
 */
function spawnHeadContainedInLocalBranch(root, headSha, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["branch", "--format=%(refname:short)", "--contains", headSha], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 5000,
  });
  if (!hasExpectedSpawnStatus(result, [0]) || typeof result.stdout !== "string") return null;
  return result.stdout.trim() !== "";
}

/**
 * How long (ms) since a worktree's own gitdir last recorded a REF-CHANGING git operation before
 * the sweep will consider it a candidate at all (NVA-B-WTLIVE-1, fifth AC-2 condition, below).
 *
 * Evidence base (scratch/nva-b-wtlive-1-probe.mjs, run 2026-09-05, not committed -- see this
 * file's own commit message and NVA-B-WTLIVE-1's dispatch record for the reproduced numbers):
 *   - Real inter-commit gaps sampled from this repository's own committed
 *     evidence/dispatch-record-*.json `commits` arrays (resolved to commit timestamps via
 *     `git log`): 12 multi-commit dispatch records, 16 gaps total, max 361s, median 125s,
 *     p90 356s between two consecutive commits made by the SAME live dispatch. That is the
 *     fastest-moving legitimate signal this repository's own history can measure.
 *   - But the reflog only advances on a REF-CHANGING operation (commit, checkout, merge, reset,
 *     `worktree add` itself) -- a live dispatch reading, investigating, or running a long verify
 *     pass between commits produces NO reflog activity at all, and this repository's dispatch
 *     records track tool-use counts, not wall-clock time, so the true worst-case "live but
 *     git-silent" stretch cannot be measured directly from repo data. That gap is disclosed, not
 *     papered over: the threshold below carries a large safety multiplier over the measured
 *     361s ceiling specifically to cover it.
 *   - The one real abandonment this mechanism exists for (backlog:
 *     pipeline.a-registered-but-abandoned-worktree-is-never-retired, 2026-08-28) was stale by
 *     TWO DAYS (172800s) before anyone noticed. A threshold far below that still catches it.
 * 6 hours (21600s) is ~60x the measured 361s worst-case commit-to-commit gap, and ~1/8 of the one
 * measured real abandonment span -- comfortably on the decline side of "might still be live",
 * comfortably on the retire side of "definitely abandoned by everyone".
 */
const WORKTREE_LIVENESS_THRESHOLD_MS = 6 * 60 * 60 * 1000;
/** Antigravity host-provisioned subagent worktrees stay untouched for 24 hours of reflog inactivity before bootstrap sweeps them. */
const AGY_WORKTREE_LIVENESS_THRESHOLD_MS = 24 * 60 * 60 * 1000;

/**
 * Read-only: milliseconds since `worktreePath`'s own linked gitdir (resolved via its `.git` FILE's
 * `gitdir:` pointer, exactly like readWorktreeGitdirTarget above) last recorded a REF-CHANGING git
 * operation, read from the mtime of `<gitdir>/logs/HEAD` -- the per-worktree HEAD reflog every
 * linked worktree gets from `git worktree add` onward, for BOTH an attached-branch worktree
 * (createBranchWorktree's shape) and a detached one (the shape `git worktree list --porcelain`
 * itself reports "detached", and the shape the 2026-08-28 backlog incident actually found).
 * Deliberately NOT the `.git/index` mtime: confirmed empirically
 * (scratch/nva-b-wtlive-1-probe.mjs) that this module's OWN read-only admission checks
 * (`git status --porcelain`, `git branch --contains`) refresh the index's mtime themselves, which
 * would make every sweep run see its own immediately-prior sweep as "recent activity" and never
 * retire anything. The reflog carries no such self-contamination: confirmed empirically that
 * neither of those two calls ever touches it, while an actual commit always does, for both
 * worktree shapes. `null` on any failure to resolve the gitdir or read the reflog's mtime --
 * callers MUST fail closed (an undeterminable age is never "old enough to retire").
 */
function readWorktreeLivenessAgeMs(worktreePath) {
  let gitdirTarget;
  try { gitdirTarget = readWorktreeGitdirTarget(join(worktreePath, ".git"), worktreePath); }
  catch { return null; }
  if (gitdirTarget === null) return null;
  let stat;
  try { stat = statSync(join(gitdirTarget, "logs", "HEAD")); }
  catch { return null; }
  if (!stat.isFile()) return null;
  return Date.now() - stat.mtimeMs;
}

/**
 * The two path prefixes, resolved relative to the repository's own TRUE primary checkout root
 * (`resolvePrimaryCheckoutRoot` above, derived from `--git-common-dir` -- NEVER a candidate's own
 * root, NEVER trusted from "git worktree list"'s ordering, and NEVER the worktree the sweep
 * happens to be running from), that the Pipeline itself provisions worktrees under. Confirmed by
 * direct read (NVA-B-WTLIVE-2) rather than assumed:
 *   - ".claude/worktrees/" -- the exact prefix planOrphanWorktreeDirectories above already
 *     scopes its sibling orphan-directory sweep to (resolve(root, ".claude", "worktrees")).
 *   - "branch/" -- worktree-lifecycle.mjs's canonicalBranchTarget resolves every attached-branch
 *     worktree's target to resolve(primaryRoot, "branch", ...segments), and
 *     canonicalDetachedTarget resolves every detached worktree's target one level further
 *     nested, under resolve(primaryRoot, "branch", "detached", ...) -- so "branch/" alone
 *     already covers both createBranchWorktree's and createDetachedWorktree's own shapes.
 * Used ONLY by the opt-in Pipeline-path restriction the unattended bootstrap sweep requests
 * (NVA-B-WTLIVE-2, PO decision) -- never by the deliberate-invocation default path, which keeps
 * retiring any registered worktree regardless of location (c352528f, unchanged).
 *
 * CORRECTED 2026-09-05 (NVA-B-WTLIVE-3, T1 Critic finding, major): this comment (and the anchor
 * `isUnderPipelineOwnedWorktreePrefix` below actually resolves against) used to name the
 * "identified main worktree root" -- `resolveMainWorktreePath`'s `--show-toplevel` result, which
 * reports whichever worktree the CURRENT PROCESS happens to be running from, not the repository's
 * true primary checkout. That was a false claim: run from inside a linked worktree, the prefixes
 * resolved relative to THAT worktree, silently degrading the restriction to a no-op. See
 * `resolvePrimaryCheckoutRoot`'s own doc comment for the corrected anchor.
 */
const PIPELINE_OWNED_WORKTREE_PREFIX_SEGMENTS = [
  [".claude", "worktrees"],
  ["branch"],
];

/**
 * True when candidatePath (already realpath-resolved by the caller) resolves under one of
 * PIPELINE_OWNED_WORKTREE_PREFIX_SEGMENTS, computed relative to primaryCheckoutRoot (the
 * repository's TRUE primary checkout root, from `resolvePrimaryCheckoutRoot` -- never
 * `resolveMainWorktreePath`'s result, which is the worktree the current process happens to be
 * running from). Uses path.relative rather than a raw startsWith string comparison so a sibling
 * directory whose name merely shares the prefix as a string (e.g. "branch-other/") is never
 * misclassified as inside "branch/", and so ".."-escaping or a different drive/root never
 * matches either.
 */
function isAntigravitySubagentWorktreePath(candidatePath, deps = {}) {
  const home = typeof deps.homeDir === "string" && deps.homeDir !== "" ? deps.homeDir : homedir();
  let agyRoot;
  try { agyRoot = realpathSync(resolve(home, ".gemini", "antigravity-cli", "worktrees")); }
  catch { return false; }
  const rel = relative(agyRoot, candidatePath);
  if (rel === "" || rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) return false;
  const segments = rel.split(/[\\/]/u).filter(Boolean);
  return segments.length === 2 && segments[1].startsWith("subagent-");
}

function isUnderPipelineOwnedWorktreePrefix(primaryCheckoutRoot, candidatePath, deps = {}) {
  if (isAntigravitySubagentWorktreePath(candidatePath, deps)) return true;
  return PIPELINE_OWNED_WORKTREE_PREFIX_SEGMENTS.some((segments) => {
    const base = resolve(primaryCheckoutRoot, ...segments);
    if (candidatePath === base) return true;
    const rel = relative(base, candidatePath);
    return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
  });
}

/**
 * Evaluates exactly ONE registered worktree entry against the AC-2 admission conditions, in
 * cheapest-first order (no subprocess spawned before one is actually needed), stopping at the
 * first one that fails or is undeterminable. Shared by planRegisteredWorktreeRetirement and
 * retireRegisteredWorktrees's own pre-mutation re-check, so both ever apply exactly one
 * definition of "retirable" (AC-4: reuse the mechanism rather than inventing a second one). Any
 * undeterminable step ("unknown-...") declines exactly like a failed condition -- ambiguity is
 * never treated as permission.
 *
 * restrictToPipelineOwnedPaths (NVA-B-WTLIVE-2, PO decision, default false): a SIXTH, additive,
 * OPT-IN condition requested only by the unattended bootstrap sweep -- never by the default,
 * deliberate-invocation path, whose behavior is byte-for-byte unchanged when this stays false.
 * Checked after the main-worktree and running-worktree comparisons, before either subprocess
 * call, since it is a pure path computation on an already-realpath-resolved value: cheapest-first,
 * and it short-circuits both "git status" and "git branch --contains" for every candidate outside
 * the allowlist. Anchored to primaryCheckoutRoot (resolvePrimaryCheckoutRoot's result), never to
 * mainWorktreePath -- see that function's own doc comment (NVA-B-WTLIVE-3).
 *
 * The running-worktree comparison (NVA-B-WTLIVE-3, additive safety condition, checked
 * unconditionally regardless of restrictToPipelineOwnedPaths): the sweep must never retire the
 * worktree the CURRENT PROCESS is actually running from, independent of the separately
 * known-imperfect (F3, out of scope here) main-worktree check above. Before the allowlist-anchor
 * fix this was accidentally covered whenever the running worktree also happened to be
 * mislabeled "main" by resolveMainWorktreePath; now that the anchor is corrected, a running
 * worktree that sits under an allowlisted prefix (e.g. branch/) is no longer protected by that
 * accident, so this is now an explicit, separate condition. An undeterminable
 * runningWorktreePath (null) declines every candidate for this condition, exactly like every
 * other "unknown-..." status elsewhere in this evaluator -- ambiguity is never treated as
 * permission to retire the worktree we might ourselves be running from.
 */
function evaluateWorktreeCandidate({
  root,
  mainWorktreePath,
  primaryCheckoutRoot,
  runningWorktreePath,
  item,
  deps,
  restrictToPipelineOwnedPaths = false,
}) {
  let realPath;
  try { realPath = realpathSync(item.rawPath); }
  catch { return { path: item.rawPath, status: "unknown-path-unavailable" }; }
  if (realPath === mainWorktreePath) {
    return { path: realPath, status: "skipped-main-worktree" };
  }
  if (runningWorktreePath === null) {
    return { path: realPath, status: "unknown-running-worktree-unavailable" };
  }
  if (realPath === runningWorktreePath) {
    return { path: realPath, status: "skipped-running-worktree" };
  }
  const isAgySubagent = isAntigravitySubagentWorktreePath(realPath, deps);
  if (restrictToPipelineOwnedPaths && !isUnderPipelineOwnedWorktreePrefix(primaryCheckoutRoot, realPath, deps)) {
    return { path: realPath, status: "declined-outside-pipeline-paths" };
  }
  if (item.headSha === null || !HEAD_SHA_SHAPE.test(item.headSha)) {
    return { path: realPath, status: "unknown-head-unavailable" };
  }
  if (item.locked) {
    return { path: realPath, headSha: item.headSha, status: "declined-locked" };
  }
  const statusOutput = spawnWorktreeStatusPorcelain(realPath, deps);
  if (statusOutput === null) {
    return { path: realPath, headSha: item.headSha, status: "unknown-status-unavailable" };
  }
  if (statusOutput !== "") {
    return { path: realPath, headSha: item.headSha, status: "declined-not-clean" };
  }
  const contains = spawnHeadContainedInLocalBranch(root, item.headSha, deps);
  if (contains === null) {
    return { path: realPath, headSha: item.headSha, status: "unknown-branch-containment-unavailable" };
  }
  if (!contains) {
    return { path: realPath, headSha: item.headSha, status: "declined-head-not-contained" };
  }
  const livenessAgeMs = readWorktreeLivenessAgeMs(realPath);
  if (livenessAgeMs === null) {
    return { path: realPath, headSha: item.headSha, status: "unknown-liveness-unavailable" };
  }
  const livenessThresholdMs = isAgySubagent ? AGY_WORKTREE_LIVENESS_THRESHOLD_MS : WORKTREE_LIVENESS_THRESHOLD_MS;
  if (livenessAgeMs < livenessThresholdMs) {
    return { path: realPath, headSha: item.headSha, status: "declined-recent-activity" };
  }
  return { path: realPath, headSha: item.headSha, status: "retirable" };
}

/**
 * Plans retirement of every REGISTERED worktree `git worktree list --porcelain` reports for
 * `rootDir`'s repository -- the complement of planOrphanWorktreeDirectories above, which only
 * ever considers a directory `git worktree list` no longer knows about at all. Backlog:
 * pipeline.a-registered-but-abandoned-worktree-is-never-retired (2026-08-28).
 *
 * Read-only: performs no deletion. A worktree is admitted (`status: "retirable"`) only when ALL
 * FIVE of these hold (AC-2), each checked by evaluateWorktreeCandidate above:
 *   1. it is not the main worktree (resolveMainWorktreePath, direct path comparison -- never
 *      inferred from list ordering);
 *   2. its working tree is clean (`git status --porcelain` empty, run inside the worktree);
 *   3. its HEAD is an ancestor of, or equal to, a local branch tip (`git branch --contains`);
 *   4. it carries no `locked` entry in `git worktree list --porcelain`;
 *   5. (NVA-B-WTLIVE-1) its own gitdir reflog (`logs/HEAD`) has recorded no ref-changing git
 *      operation within WORKTREE_LIVENESS_THRESHOLD_MS -- the fifth, additive condition that
 *      catches the case the first four alone cannot: a worktree a live dispatch is CURRENTLY
 *      using, which becomes clean + HEAD-at-branch-tip + unlocked the moment that dispatch makes
 *      its own first commit (recurs after every later commit too, not only once at creation).
 * Anything short of all five is returned with a distinct declined-/unknown- status naming which
 * check stopped it -- fail-open by design, exactly the orphan branch's own posture: ambiguity
 * always resolves to leaving the worktree alone, never to retiring it.
 *
 * restrictToPipelineOwnedPaths (NVA-B-WTLIVE-2, PO decision, default false): requests the SIXTH,
 * additive, opt-in condition from evaluateWorktreeCandidate above -- a candidate outside both
 * Pipeline-owned prefixes is declined as "declined-outside-pipeline-paths" regardless of how it
 * scores on the other five. Default false leaves every existing caller's behavior byte-for-byte
 * unchanged; only the unattended bootstrap sweep (runBootstrapWorktreeSweep) passes true.
 *
 * `status: "unknown-git-worktree-list-unavailable"` at the top level (empty `entries`) is
 * returned when the underlying `git worktree list`/`git rev-parse --show-toplevel` calls
 * themselves fail (or, when restrictToPipelineOwnedPaths is requested, when
 * resolvePrimaryCheckoutRoot itself fails) -- there is no candidate list to evaluate at all in
 * that case, unlike the orphan branch above, which already has an independent directory listing
 * to fall back on.
 *
 * runningWorktreePath (NVA-B-WTLIVE-3, default undefined -> resolveRunningWorktreePath(deps),
 * i.e. the realpath of the current process's own cwd): the value evaluateWorktreeCandidate's new
 * "never retire the worktree we are running from" condition compares every candidate against.
 * Exposed as an explicit parameter (rather than only ever computed internally) so a test can pin
 * it directly without needing to chdir the whole test process into a throwaway fixture worktree.
 */
export function planRegisteredWorktreeRetirement({
  rootDir,
  deps = {},
  restrictToPipelineOwnedPaths = false,
  runningWorktreePath,
} = {}) {
  const root = realpathSync(resolve(rootDir));
  const stdout = spawnWorktreeListPorcelain(root, deps);
  const mainWorktreePath = resolveMainWorktreePath(root, deps);
  const primaryCheckoutRoot = restrictToPipelineOwnedPaths ? resolvePrimaryCheckoutRoot(root, deps) : null;
  const resolvedRunningWorktreePath = runningWorktreePath !== undefined
    ? runningWorktreePath
    : resolveRunningWorktreePath(deps);
  if (stdout === null || mainWorktreePath === null || (restrictToPipelineOwnedPaths && primaryCheckoutRoot === null)) {
    return {
      schema: REGISTERED_WORKTREE_RETIREMENT_PLAN_SCHEMA,
      status: "unknown-git-worktree-list-unavailable",
      entries: [],
    };
  }
  const entries = parseWorktreeListPorcelain(stdout)
    .map((item) => evaluateWorktreeCandidate({
      root,
      mainWorktreePath,
      primaryCheckoutRoot,
      runningWorktreePath: resolvedRunningWorktreePath,
      item,
      deps,
      restrictToPipelineOwnedPaths,
    }));
  return {
    schema: REGISTERED_WORKTREE_RETIREMENT_PLAN_SCHEMA,
    status: "ready",
    entries,
  };
}

/**
 * Retires every REGISTERED worktree planRegisteredWorktreeRetirement marks "retirable", via
 * `git worktree remove` (never a raw filesystem delete -- a registered worktree carries
 * administrative state under the Git common dir that only `git worktree remove` cleans up
 * correctly).
 *
 * AC-4: never acts on an externally supplied plan -- this function only ever derives its OWN
 * plan (there is no plan parameter to accept), so it structurally cannot act on a plan it did not
 * produce. Immediately before EACH removal it re-derives fresh porcelain/status/branch state and
 * re-runs evaluateWorktreeCandidate on that exact candidate again (the same single evaluator
 * planRegisteredWorktreeRetirement itself uses, per AC-4's "reuse the mechanism" instruction) --
 * a worktree that became dirty, gained a lock, or moved its HEAD between the plan above and this
 * exact moment is caught here and retained, never removed.
 *
 * restrictToPipelineOwnedPaths (NVA-B-WTLIVE-2, PO decision, default false): forwarded unchanged
 * to BOTH the initial plan above and the pre-mutation recheck below, so a caller requesting the
 * restriction can never have a candidate slip past it at recheck time merely because only the
 * plan call was told to restrict. Default false leaves this function's own default behavior
 * byte-for-byte unchanged (c352528f, the already-reviewed deliberate-invocation design) -- only
 * the unattended bootstrap sweep passes true.
 *
 * runningWorktreePath (NVA-B-WTLIVE-3): forwarded unchanged to BOTH the initial plan above and the
 * pre-mutation recheck below, resolved exactly ONCE up front (the current process does not move
 * mid-sweep, so recomputing it per candidate would only add subprocess-free realpath calls without
 * changing the answer) so both the plan and every recheck compare against the identical value.
 */
export function retireRegisteredWorktrees({ rootDir, deps = {}, restrictToPipelineOwnedPaths = false, runningWorktreePath } = {}) {
  const root = realpathSync(resolve(rootDir));
  const resolvedRunningWorktreePath = runningWorktreePath !== undefined
    ? runningWorktreePath
    : resolveRunningWorktreePath(deps);
  const plan = planRegisteredWorktreeRetirement({
    rootDir: root,
    deps,
    restrictToPipelineOwnedPaths,
    runningWorktreePath: resolvedRunningWorktreePath,
  });
  if (plan.status !== "ready") {
    return { status: plan.status, retiredCount: 0, retained: plan.entries };
  }
  let retired = 0;
  const retained = [];
  for (const entry of plan.entries) {
    if (entry.status !== "retirable") {
      retained.push(entry);
      continue;
    }
    const stdout = spawnWorktreeListPorcelain(root, deps);
    const mainWorktreePath = resolveMainWorktreePath(root, deps);
    const primaryCheckoutRoot = restrictToPipelineOwnedPaths ? resolvePrimaryCheckoutRoot(root, deps) : null;
    if (stdout === null || mainWorktreePath === null || (restrictToPipelineOwnedPaths && primaryCheckoutRoot === null)) {
      retained.push({ ...entry, status: "unknown-git-worktree-list-unavailable" });
      continue;
    }
    const fresh = parseWorktreeListPorcelain(stdout).find((item) => {
      try { return realpathSync(item.rawPath) === entry.path; } catch { return false; }
    });
    if (!fresh) {
      retained.push({ ...entry, status: "changed" });
      continue;
    }
    const recheck = evaluateWorktreeCandidate({
      root,
      mainWorktreePath,
      primaryCheckoutRoot,
      runningWorktreePath: resolvedRunningWorktreePath,
      item: fresh,
      deps,
      restrictToPipelineOwnedPaths,
    });
    if (recheck.status !== "retirable") {
      retained.push(recheck);
      continue;
    }
    const spawn = deps.spawn ?? spawnSync;
    const result = spawn("git", ["worktree", "remove", entry.path], {
      cwd: root,
      encoding: "utf8",
      shell: false,
      timeout: 15000,
    });
    if (!hasExpectedSpawnStatus(result, [0])) {
      retained.push({ ...entry, status: "removal-failed" });
      continue;
    }
    if (isAntigravitySubagentWorktreePath(entry.path, deps)) {
      try { rmdirSync(dirname(entry.path)); } catch { /* non-empty or already removed */ }
    }
    retired += 1;
  }
  return { status: "ready", retiredCount: retired, retained };
}

export const sessionCleanupRecoveryInternals = {
  securePrivateDirectory,
  safePrivateFile,
  recoveryJournalPaths,
  backupBeforeMutation,
  backupOnboardingPrivateState,
  externalRetirementManifestPath,
};

const SDC_SCHEMA = "pipeline.descriptor-custody.v1";

const SDC_KINDS = ["continuity", "override", "ceremony", "dispatch", "armed-capability"];

const sdcSha = value => createHash("sha256").update(value).digest("hex");

const sdcDigest = value => sdcSha(sdcCanonical(value));

const sdcOwn = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

const sdcId = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{2,79}$/u.test(value);

const sdcTime = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

const sdcRelative = value => typeof value === "string" && value.length > 0 && !isAbsolute(value) && !value.includes("\\") && !value.includes("\0") && value.split("/").every(p => p && p !== "." && p !== "..");

const sdcRef = value => sdcOwn(value, ["path", "sha256", "size"]) && sdcRelative(value.path) && SHA256.test(value.sha256) && Number.isSafeInteger(value.size) && value.size >= 0;

const sdcTarget = value => sdcOwn(value, ["path", "schema", "sha256", "size", "identity"]) && sdcRelative(value.path) && typeof value.schema === "string" && SHA256.test(value.sha256) && Number.isSafeInteger(value.size) && value.size > 0
  && sdcOwn(value.identity, ["dev", "ino", "mode", "nlink"]) && /^\d+$/u.test(value.identity.dev) && /^\d+$/u.test(value.identity.ino) && Number.isSafeInteger(value.identity.mode) && value.identity.mode >= 0 && value.identity.nlink === 1;

const sdcRepository = value => sdcOwn(value, ["primaryRoot", "commonDir", "candidate"]) && isAbsolute(value.primaryRoot) && isAbsolute(value.commonDir) && sdcOwn(value.candidate, ["commit", "tree"]) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value.candidate.commit) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value.candidate.tree) && value.candidate.commit.length === value.candidate.tree.length && value.candidate.commit !== value.candidate.tree;

const sdcManifest = value => value?.state === "present" ? sdcOwn(value, ["state", "target", "revision"]) && sdcTarget(value.target) && value.target.schema === "pipeline.session-cleanup-manifest.v1" && Number.isSafeInteger(value.revision) && value.revision >= 0 : sdcOwn(value, ["state", "path"]) && value.state === "absent" && sdcRelative(value.path);

const sdcInventory = value => Array.isArray(value) && value.length === 5 && value.every((entry, i) => sdcOwn(entry, ["kind", "status", "producer", "sourceRefs", "bindingSha256", "assurance"]) && entry.kind === SDC_KINDS[i] && ["absent", "cleared", "held", "unavailable"].includes(entry.status) && typeof entry.producer === "string" && entry.producer.length > 0 && Array.isArray(entry.sourceRefs) && entry.sourceRefs.every(sdcRef) && (entry.status === "unavailable" || entry.sourceRefs.length > 0) && (entry.bindingSha256 === null || SHA256.test(entry.bindingSha256)) && ["physical-readback", "controlled-unit-method"].includes(entry.assurance));

const sdcConfirmation = value => sdcOwn(value, ["sessionId", "ownerNonceSha256", "confirmedEnded"]) && sdcId(value.sessionId) && SHA256.test(value.ownerNonceSha256) && value.confirmedEnded === true;

const sdcRequesterShape = r => sdcOwn(r, ["sessionId", "descriptorSha256", "ownerNonceSha256", "transportRef", "assurance"]) && sdcId(r.sessionId) && SHA256.test(r.descriptorSha256) && SHA256.test(r.ownerNonceSha256) && sdcRef(r.transportRef) && ["native-bound", "controlled-unit-method"].includes(r.assurance);

const sdcOwnerShape = o => sdcOwn(o, ["schema", "sessionId", "descriptorSha256", "status", "assurance"]) && o.schema === "pipeline.session-owner-observation.v1" && sdcId(o.sessionId) && SHA256.test(o.descriptorSha256) && ["unavailable", "unobserved", "live", "reused", "not-live"].includes(o.status) && ["native-observed", "controlled-unit-method"].includes(o.assurance);

function sdcStop(code, status = "refused") { const error = new Error(code); error.code = code; error.sdcStatus = status; throw error; }

function sdcEnvelope(kind, status, code, extra = {}) {
  return { schema: `pipeline.descriptor-custody-${kind}-result.v1`, status, code, ...extra,
    nextAction: status === "interrupted" ? "resume-signed-descriptor-custody" : status === "prepared" ? "obtain-descriptor-custody-proof" : status === "refused" || status === "unavailable" ? "inspect-descriptor-custody" : null };
}

function sdcPath(repository, path) {
  if (!sdcRelative(path) || !path.startsWith(".git/agent-pipeline/")) sdcStop("SDC-PRIVATE-PATH");
  const result = join(repository.commonDir, path.slice(5));
  for (let cursor = result; cursor !== repository.commonDir; cursor = dirname(cursor)) {
    if (existsSync(cursor) && (lstatSync(cursor).isSymbolicLink() || realpathSync(cursor) !== resolve(cursor))) sdcStop("SDC-PRIVATE-PATH");
    if (dirname(cursor) === cursor) sdcStop("SDC-PRIVATE-PATH");
  }
  return result;
}

function sdcRead(repository, path) {
  const physical = sdcPath(repository, path), before = lstatSync(physical);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || (process.platform !== "win32" && (before.mode & 0o077))) sdcStop("SDC-PRIVATE-PATH");
  if (process.platform === "win32" && (assessWindowsPrivatePath(physical).status !== "secure" || assessWindowsPrivatePath(dirname(physical)).status !== "secure")) sdcStop("SDC-PRIVATE-PATH");
  if (before.size > 1024 * 1024) sdcStop("SDC-SHAPE");
  const bytes = readFileSync(physical), after = lstatSync(physical);
  if (before.dev !== after.dev || before.ino !== after.ino || before.mode !== after.mode || before.nlink !== after.nlink || sdcSha(bytes) !== sdcSha(readFileSync(physical))) sdcStop("SDC-PRIVATE-PATH");
  return { bytes, ref: { path, sha256: sdcSha(bytes), size: bytes.length } };
}

function sdcCheckRef(repository, ref) {
  if (!sdcRef(ref)) sdcStop("SDC-SHAPE");
  const observed = sdcRead(repository, ref.path);
  if (observed.ref.sha256 !== ref.sha256 || observed.ref.size !== ref.size) sdcStop("SDC-AUTHORITY-CAS");
  return observed;
}

function sdcRequester(value, repository) {
  if (!sdcOwn(value, ["status", "requester"]) || value.status !== "bound") sdcStop("SDC-REQUESTER-UNAVAILABLE", "unavailable");
  const r = value.requester;
  if (!sdcOwn(r, ["sessionId", "descriptorSha256", "ownerNonceSha256", "transportRef", "assurance"]) || !sdcId(r.sessionId) || !SHA256.test(r.descriptorSha256) || !SHA256.test(r.ownerNonceSha256) || !sdcRef(r.transportRef) || !["native-bound", "controlled-unit-method"].includes(r.assurance)) sdcStop("SDC-REQUESTER-UNAVAILABLE", "unavailable");
  sdcCheckRef(repository, r.transportRef);
  const loaded = loadSessionDescriptor(repository.primaryRoot, r.sessionId, { expectedDescriptorSha256: r.descriptorSha256 });
  if (sdcSha(loaded.ownerNonce) !== r.ownerNonceSha256) sdcStop("SDC-REQUESTER-UNAVAILABLE", "unavailable");
  return r;
}

function sdcObserve(rootDir, sessionId, deps, packet = null, journal = null, underLock = false) {
  let physical;
  try { physical = inspectSignedDescriptorCustodyInputs(rootDir, sessionId, { archivedDescriptorSha256: journal ? packet.descriptor.sha256 : null }); }
  catch (error) { if (error.code?.startsWith("SDC-")) throw error; sdcStop(packet ? "SDC-DESCRIPTOR-CAS" : "SDC-DESCRIPTOR-UNAVAILABLE", packet ? "refused" : "unavailable"); }
  const repository = physical.repository;
  // Refuse physical drift before calling an observation adapter bound to the old target.
  if (packet) {
    if (repository.primaryRoot !== packet.repository.primaryRoot || repository.commonDir !== packet.repository.commonDir) sdcStop("SDC-ROOT");
    if (sdcDigest(repository.candidate) !== sdcDigest(packet.repository.candidate)) sdcStop("SDC-CANDIDATE");
    if (sdcSha(physical.ownerNonce) !== packet.session.ownerNonceSha256 || physical.descriptor.sha256 !== packet.descriptor.sha256 || physical.descriptor.size !== packet.descriptor.size || (physical.activePresent && sdcDigest(physical.descriptor) !== sdcDigest(packet.descriptor))) sdcStop("SDC-DESCRIPTOR-CAS");
    if (sdcDigest(physical.manifest) !== sdcDigest(packet.manifest)) sdcStop("SDC-MANIFEST-CAS");
  }
  let requester, owner, authorities;
  try {
    requester = sdcRequester((deps.observeRequester ?? (() => ({ status: "unavailable", code: "SDC-REQUESTER-UNAVAILABLE" })))({ repository }), repository);
    if (requester.sessionId === sessionId || requester.ownerNonceSha256 === sdcSha(physical.ownerNonce)) sdcStop("SDC-OWN-SESSION");
    owner = deps.observeOwner ? deps.observeOwner({ rootDir: repository.primaryRoot, sessionId, descriptorSha256: physical.descriptor.sha256 })
      : { ...inspectSessionOwnerRuntime(rootDir, sessionId), schema: "pipeline.session-owner-observation.v1", assurance: "native-observed" };
    if (!sdcOwn(owner, ["schema", "sessionId", "descriptorSha256", "status", "assurance"]) || owner.schema !== "pipeline.session-owner-observation.v1" || owner.sessionId !== sessionId || owner.descriptorSha256 !== physical.descriptor.sha256 || !["unavailable", "unobserved", "live", "reused", "not-live"].includes(owner.status) || !["native-observed", "controlled-unit-method"].includes(owner.assurance)) sdcStop("SDC-OWNER-UNAVAILABLE", "unavailable");
    if (owner.status === "live") sdcStop("SDC-OWNER-LIVE");
    if (owner.status === "reused") sdcStop("SDC-OWNER-REUSED");
    authorities = deps.observeAuthorities ? deps.observeAuthorities({ repository, sessionId, ownerNonceSha256: sdcSha(physical.ownerNonce), descriptorSha256: physical.descriptor.sha256 })
      : SDC_KINDS.map(kind => ({ kind, status: "unavailable", producer: "session-cleanup-recovery#unwired-authority-observer", sourceRefs: [], bindingSha256: null, assurance: "physical-readback" }));
    if (!sdcInventory(authorities)) sdcStop("SDC-AUTHORITY-UNAVAILABLE", "unavailable");
    for (const entry of authorities) {
      if (entry.status === "unavailable") sdcStop("SDC-AUTHORITY-UNAVAILABLE", "unavailable");
      if (entry.status === "held") sdcStop("SDC-AUTHORITY-HELD");
      for (const ref of entry.sourceRefs) sdcCheckRef(repository, ref);
    }
  } catch (error) { if (error.code?.startsWith("SDC-")) throw error; sdcStop("SDC-OBSERVATION-UNAVAILABLE", "unavailable"); }
  const observedAt = (deps.now ?? (() => new Date().toISOString()))();
  if (!sdcTime(observedAt)) sdcStop("SDC-OBSERVATION-UNAVAILABLE", "unavailable");
  if (!underLock && physical.manifestLock.status !== "absent") sdcStop("SDC-LOCK-HELD");
  const observation = { repository, requester, sessionId, ownerNonceSha256: sdcSha(physical.ownerNonce), descriptor: physical.descriptor,
    manifest: physical.manifest, owner, authorities, authoritySha256: sdcDigest(authorities), manifestLock: physical.manifestLock, observedAt };
  if (packet) {
    if (repository.primaryRoot !== packet.repository.primaryRoot || repository.commonDir !== packet.repository.commonDir) sdcStop("SDC-ROOT");
    if (sdcDigest(repository.candidate) !== sdcDigest(packet.repository.candidate)) sdcStop("SDC-CANDIDATE");
    if (observation.ownerNonceSha256 !== packet.session.ownerNonceSha256 || physical.descriptor.sha256 !== packet.descriptor.sha256 || physical.descriptor.size !== packet.descriptor.size || (physical.activePresent && sdcDigest(physical.descriptor) !== sdcDigest(packet.descriptor))) sdcStop("SDC-DESCRIPTOR-CAS");
    if (sdcDigest(physical.manifest) !== sdcDigest(packet.manifest)) sdcStop("SDC-MANIFEST-CAS");
    if (observation.authoritySha256 !== packet.authority.sha256) sdcStop("SDC-AUTHORITY-CAS");
  }
  // Adapters may observe concurrently changing state, but cannot waive physical CAS.
  const latest = inspectSignedDescriptorCustodyInputs(rootDir, sessionId, { archivedDescriptorSha256: journal ? packet.descriptor.sha256 : null });
  if (sdcDigest(latest.repository) !== sdcDigest(repository)) sdcStop("SDC-CANDIDATE");
  if (sdcDigest(latest.descriptor) !== sdcDigest(physical.descriptor) || latest.activePresent !== physical.activePresent) sdcStop("SDC-DESCRIPTOR-CAS");
  if (sdcDigest(latest.manifest) !== sdcDigest(physical.manifest)) sdcStop("SDC-MANIFEST-CAS");
  for (const entry of authorities) for (const ref of entry.sourceRefs) sdcCheckRef(repository, ref);
  sdcCheckRef(repository, requester.transportRef);
  return { physical: latest, observation };
}

export function prepareSignedDescriptorCustody({ rootDir, sessionId } = {}, deps = {}) {
  try {
    if (typeof rootDir !== "string" || !isAbsolute(rootDir) || !sdcId(sessionId)) sdcStop("SDC-SHAPE");
    const { observation } = sdcObserve(rootDir, sessionId, deps);
    return sdcEnvelope("prepare", "prepared", "SDC-PREPARED", { observation });
  } catch (error) { return sdcEnvelope("prepare", error.sdcStatus ?? "unavailable", error.code?.startsWith("SDC-") ? error.code : "SDC-OBSERVATION-UNAVAILABLE", { observation: null }); }
}

function sdcValidPacket(p) {
  return sdcOwn(p, ["schema", "repository", "session", "descriptor", "manifest", "authority", "sessionEndedConfirmation", "classification", "disposition", "archiveDestination", "expiresAt", "casPrecondition"])
    && p.schema === SDC_SCHEMA && sdcRepository(p.repository) && sdcOwn(p.session, ["sessionId", "ownerNonceSha256"]) && sdcId(p.session.sessionId) && SHA256.test(p.session.ownerNonceSha256)
    && sdcTarget(p.descriptor) && ["pipeline.session-descriptor.v1", "pipeline.session-descriptor.v2"].includes(p.descriptor.schema)
    && p.descriptor.path === `.git/agent-pipeline/session-descriptors/active/${p.session.sessionId}.json`
    && sdcManifest(p.manifest) && (p.manifest.state === "present" ? p.manifest.target.path : p.manifest.path) === `.git/agent-pipeline/session-cleanup/active/${p.session.sessionId}.json`
    && sdcOwn(p.authority, ["entries", "sha256"]) && sdcInventory(p.authority.entries) && p.authority.entries.every(e => ["absent", "cleared"].includes(e.status)) && p.authority.sha256 === sdcDigest(p.authority.entries)
    && sdcConfirmation(p.sessionEndedConfirmation) && p.sessionEndedConfirmation.sessionId === p.session.sessionId && p.sessionEndedConfirmation.ownerNonceSha256 === p.session.ownerNonceSha256
    && p.classification === "authority-descriptor" && p.disposition === "archive-descriptor-custody-retain-resources"
    && p.archiveDestination === `.git/agent-pipeline/session-descriptors/signed-custody/archived/${p.session.sessionId}.${p.descriptor.sha256}.json` && sdcTime(p.expiresAt)
    && sdcOwn(p.casPrecondition, ["descriptorSha256", "manifestSha256", "authoritySha256", "archiveExpected"]) && p.casPrecondition.descriptorSha256 === p.descriptor.sha256 && p.casPrecondition.manifestSha256 === (p.manifest.state === "present" ? p.manifest.target.sha256 : null) && p.casPrecondition.authoritySha256 === p.authority.sha256
    && sdcOwn(p.casPrecondition.archiveExpected, ["state", "archiveRef", "dispositionRef", "journalRef"]) && p.casPrecondition.archiveExpected.state === "absent" && p.casPrecondition.archiveExpected.archiveRef === null && p.casPrecondition.archiveExpected.dispositionRef === null && p.casPrecondition.archiveExpected.journalRef === null;
}

function sdcIntent(packet) {
  return sdcCreateIntent({ kind: "descriptor-custody", featureId: "descriptor-custody", planSha256: sdcSha(SDC_SCHEMA),
    specSha256: "141b8a696c97573cf7ac39d5e974cc816eeda8c4ee44f7460e7e4d1d566fc468", candidate: packet.repository.candidate,
    policyRevision: "descriptor-custody-v1", subjectSha256: sdcDigest(packet), decision: "archive-descriptor-custody" });
}

export function buildSignedDescriptorCustodyPackage({ observation: o, sessionEndedConfirmation, expiresAt } = {}) {
  try {
    if (!sdcOwn(o, ["repository", "requester", "sessionId", "ownerNonceSha256", "descriptor", "manifest", "owner", "authorities", "authoritySha256", "manifestLock", "observedAt"]) || !sdcTime(o.observedAt) || !sdcTime(expiresAt) || Date.parse(expiresAt) <= Date.parse(o.observedAt) || !sdcConfirmation(sessionEndedConfirmation)
      || !sdcRepository(o.repository) || !sdcRequesterShape(o.requester) || !sdcOwnerShape(o.owner) || o.owner.sessionId !== o.sessionId || o.owner.descriptorSha256 !== o.descriptor?.sha256
      || !sdcOwn(o.manifestLock, ["status", "path"]) || !sdcRelative(o.manifestLock.path) || !["unavailable", "unobserved", "not-live"].includes(o.owner.status) || o.requester.sessionId === o.sessionId || o.requester.ownerNonceSha256 === o.ownerNonceSha256 || o.manifestLock.status !== "absent") sdcStop("SDC-SHAPE");
    const packet = { schema: SDC_SCHEMA, repository: structuredClone(o.repository), session: { sessionId: o.sessionId, ownerNonceSha256: o.ownerNonceSha256 }, descriptor: structuredClone(o.descriptor), manifest: structuredClone(o.manifest), authority: { entries: structuredClone(o.authorities), sha256: o.authoritySha256 }, sessionEndedConfirmation: structuredClone(sessionEndedConfirmation), classification: "authority-descriptor", disposition: "archive-descriptor-custody-retain-resources", archiveDestination: `.git/agent-pipeline/session-descriptors/signed-custody/archived/${o.sessionId}.${o.descriptor.sha256}.json`, expiresAt,
      casPrecondition: { descriptorSha256: o.descriptor.sha256, manifestSha256: o.manifest.state === "present" ? o.manifest.target.sha256 : null, authoritySha256: o.authoritySha256, archiveExpected: { state: "absent", archiveRef: null, dispositionRef: null, journalRef: null } } };
    if (!sdcValidPacket(packet)) sdcStop("SDC-SHAPE");
    return sdcEnvelope("build", "built", "SDC-BUILT", { package: packet, intent: sdcIntent(packet).value });
  } catch (error) { return sdcEnvelope("build", "refused", "SDC-SHAPE", { package: null, intent: null }); }
}

function sdcPaths(packet, subjectSha256) {
  const prefix = ".git/agent-pipeline/session-descriptors/signed-custody";
  return { archive: packet.archiveDestination, journal: `${prefix}/journals/${subjectSha256}.json`, disposition: `${prefix}/dispositions/${subjectSha256}.json` };
}

function sdcJournal(packet, subject, proofSha, paths) {
  if (!existsSync(sdcPath(packet.repository, paths.journal))) {
    if (existsSync(sdcPath(packet.repository, paths.archive))) sdcStop("SDC-ARCHIVE-CONFLICT");
    if (existsSync(sdcPath(packet.repository, paths.disposition))) sdcStop("SDC-DISPOSITION-CONFLICT");
    return null;
  }
  const read = sdcRead(packet.repository, paths.journal); let value;
  try { value = JSON.parse(read.bytes); } catch { sdcStop("SDC-JOURNAL-CONFLICT"); }
  if (!sdcOwn(value, ["schema", "subjectSha256", "proofSha256", "repository", "sessionId", "descriptor", "manifest", "authoritySha256", "step", "archiveRef", "dispositionRef", "createdAt", "updatedAt"]) || value.schema !== "pipeline.descriptor-custody-journal.v1" || value.subjectSha256 !== subject || value.proofSha256 !== proofSha || sdcDigest(value.repository) !== sdcDigest(packet.repository) || value.sessionId !== packet.session.sessionId || sdcDigest(value.descriptor) !== sdcDigest(packet.descriptor) || sdcDigest(value.manifest) !== sdcDigest(packet.manifest) || value.authoritySha256 !== packet.authority.sha256 || !["prepared", "archive-published", "disposition-published", "active-removed", "completed"].includes(value.step) || !sdcTime(value.createdAt) || !sdcTime(value.updatedAt)) sdcStop("SDC-JOURNAL-CONFLICT");
  const steps = ["prepared", "archive-published", "disposition-published", "active-removed", "completed"], index = steps.indexOf(value.step);
  if (index >= 1) {
    if (!sdcRef(value.archiveRef) || value.archiveRef.path !== paths.archive || value.archiveRef.sha256 !== packet.descriptor.sha256 || value.archiveRef.size !== packet.descriptor.size) sdcStop("SDC-ARCHIVE-CONFLICT");
    sdcCheckRef(packet.repository, value.archiveRef);
  } else if (value.archiveRef !== null) sdcStop("SDC-JOURNAL-CONFLICT");
  if (index >= 2) {
    if (!sdcRef(value.dispositionRef) || value.dispositionRef.path !== paths.disposition) sdcStop("SDC-DISPOSITION-CONFLICT");
    const disposition = JSON.parse(sdcCheckRef(packet.repository, value.dispositionRef).bytes);
    const expected = sdcDisposition(packet, subject, proofSha, disposition.keyReference, value.archiveRef, value.createdAt);
    if (sdcDigest(disposition) !== sdcDigest(expected)) sdcStop("SDC-DISPOSITION-CONFLICT");
  } else if (value.dispositionRef !== null) sdcStop("SDC-JOURNAL-CONFLICT");
  // A crash may occur after exclusive publication but before its journal update.
  // Recognize only exact files bound by this already validated full-subject prefix.
  if (value.archiveRef === null && existsSync(sdcPath(packet.repository, paths.archive))) {
    const archived = sdcRead(packet.repository, paths.archive);
    if (archived.ref.sha256 !== packet.descriptor.sha256 || archived.ref.size !== packet.descriptor.size) sdcStop("SDC-ARCHIVE-CONFLICT");
    value = { ...value, archiveRef: archived.ref, step: "archive-published" };
  }
  if (value.dispositionRef === null && existsSync(sdcPath(packet.repository, paths.disposition))) {
    if (value.archiveRef === null) sdcStop("SDC-DISPOSITION-CONFLICT");
    const observed = sdcRead(packet.repository, paths.disposition), disposition = JSON.parse(observed.bytes);
    if (sdcDigest(disposition) !== sdcDigest(sdcDisposition(packet, subject, proofSha, disposition.keyReference, value.archiveRef, value.createdAt))) sdcStop("SDC-DISPOSITION-CONFLICT");
    value = { ...value, dispositionRef: observed.ref, step: "disposition-published" };
  }
  return { value, ref: read.ref };
}

function sdcVerifyInternal(args, deps, underLock = false) {
  const { rootDir, package: packet, proof, anchor } = args;
  if (!sdcValidPacket(packet) || typeof rootDir !== "string" || !isAbsolute(rootDir)) sdcStop("SDC-SHAPE");
  if (!proof) sdcStop("SDC-PROOF");
  if (!sdcOwn(anchor, ["keyReference", "publicKeySha256"]) || typeof anchor.keyReference !== "string" || !anchor.keyReference || !SHA256.test(anchor.publicKeySha256)) sdcStop("SDC-ANCHOR");
  const intent = sdcIntent(packet);
  if (proof.intentSha256 !== intent.sha256) sdcStop("SDC-DOMAIN");
  const verified = sdcVerifyProof({ intent, trustPolicy: anchor, proof });
  if (!verified.verified) sdcStop(verified.code === "PO-APPROVAL-TRUST-MISMATCH" || proof.keyReference !== anchor.keyReference ? "SDC-ANCHOR" : "SDC-PROOF");
  const clock = (deps.now ?? (() => new Date().toISOString()))();
  if (!sdcTime(clock)) sdcStop("SDC-OBSERVATION-UNAVAILABLE", "unavailable");
  if (Date.parse(clock) >= Date.parse(packet.expiresAt)) sdcStop("SDC-EXPIRED");
  if (realpathSync(rootDir) !== rootDir || packet.repository.primaryRoot !== rootDir) sdcStop("SDC-ROOT");
  const repository = inspectSignedDescriptorCustodyRepository(rootDir);
  if (repository.primaryRoot !== packet.repository.primaryRoot || repository.commonDir !== packet.repository.commonDir) sdcStop("SDC-ROOT");
  if (sdcDigest(repository.candidate) !== sdcDigest(packet.repository.candidate)) sdcStop("SDC-CANDIDATE");
  const subject = sdcDigest(packet), paths = sdcPaths(packet, subject), proofSha = verified.proofSha256;
  const journal = sdcJournal(packet, subject, proofSha, paths);
  if (journal?.value.dispositionRef) {
    const disposition = JSON.parse(sdcCheckRef(packet.repository, journal.value.dispositionRef).bytes);
    if (disposition.keyReference !== anchor.keyReference) sdcStop("SDC-DISPOSITION-CONFLICT");
  }
  const observed = sdcObserve(rootDir, packet.session.sessionId, deps, packet, journal, underLock);
  if (!observed.physical.activePresent && (!journal || !["disposition-published", "active-removed", "completed"].includes(journal.value.step))) sdcStop("SDC-DESCRIPTOR-CAS");
  if (observed.physical.activePresent && journal && ["active-removed", "completed"].includes(journal.value.step)) sdcStop("SDC-DESCRIPTOR-CAS");
  return { packet, subject, proofSha, paths, journal, ...observed, clock };
}

export function verifySignedDescriptorCustodyPackage(args = {}, deps = {}) {
  try { const context = sdcVerifyInternal(args, deps); return sdcEnvelope("verify", "verified", "SDC-VERIFIED", { subjectSha256: context.subject, proofSha256: context.proofSha }); }
  catch (error) { return sdcEnvelope("verify", error.sdcStatus ?? "refused", error.code?.startsWith("SDC-") ? error.code : "SDC-OBSERVATION-UNAVAILABLE", { subjectSha256: null, proofSha256: null }); }
}

function sdcDisposition(packet, subject, proofSha, keyReference, archiveRef, createdAt) {
  return { schema: "pipeline.descriptor-custody-disposition.v1", subjectSha256: subject, proofSha256: proofSha, keyReference, sessionId: packet.session.sessionId, ownerNonceSha256: packet.session.ownerNonceSha256, descriptorSha256: packet.descriptor.sha256, archiveRef, manifestSha256: packet.casPrecondition.manifestSha256, authoritySha256: packet.authority.sha256, sessionEndedConfirmationSha256: sdcDigest(packet.sessionEndedConfirmation), disposition: packet.disposition, createdAt };
}

function sdcPublish(repository, path, bytes, previous = null) {
  const physical = sdcPath(repository, path), parent = dirname(physical);
  let ancestor = parent;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  for (const part of relative(ancestor, parent).split(sep).filter(Boolean)) {
    ancestor = join(ancestor, part); mkdirSync(ancestor, { mode: 0o700 });
  }
  if (process.platform === "win32" && hardenWindowsPrivateDirectory(parent).status !== "secure") sdcStop("SDC-PRIVATE-PATH");
  if (previous && sdcRead(repository, path).ref.sha256 !== previous.sha256) sdcStop("SDC-JOURNAL-CONFLICT");
  if (!previous) {
    const fd = openSync(physical, "wx", 0o600);
    try { writeFileSync(fd, bytes); sdcFsync(fd); } finally { closeSync(fd); }
  } else {
    const temporary = `${physical}.${randomBytes(12).toString("hex")}.tmp`, fd = openSync(temporary, "wx", 0o600);
    try { writeFileSync(fd, bytes); sdcFsync(fd); } finally { closeSync(fd); }
    try { if (sdcRead(repository, path).ref.sha256 !== previous.sha256) sdcStop("SDC-JOURNAL-CONFLICT"); renameSync(temporary, physical); }
    finally { if (existsSync(temporary)) unlinkSync(temporary); }
  }
  sdcFlushDirectory(parent);
  const read = sdcRead(repository, path);
  if (read.ref.sha256 !== sdcSha(bytes)) sdcStop("SDC-PRIVATE-PATH");
  return read.ref;
}

function sdcFlushDirectory(path) {
  let fd;
  try { fd = openSync(path, "r"); sdcFsync(fd); }
  catch (error) { if (!(process.platform === "win32" && ["EPERM", "EINVAL", "EISDIR", "EACCES", "ENOTSUP"].includes(error.code))) throw error; }
  finally { if (fd !== undefined) closeSync(fd); }
}

export function applySignedDescriptorCustody(args = {}, deps = {}) {
  let context, mutated = false, archiveRef = null, dispositionRef = null, journalRef = null;
  const output = (status, code) => sdcEnvelope("apply", status, code, { subjectSha256: context?.subject ?? null, proofSha256: context?.proofSha ?? null, mutated, archiveRef, dispositionRef, journalRef });
  const stage = name => {
    if (deps.onCustodyStage) {
      const event = Object.freeze({ stage: name, subjectSha256: context.subject, sessionId: context.packet.session.sessionId,
        descriptorPath: sdcPath(context.packet.repository, context.packet.descriptor.path), manifestPath: sdcPath(context.packet.repository, context.packet.manifest.state === "present" ? context.packet.manifest.target.path : context.packet.manifest.path), archivePath: sdcPath(context.packet.repository, context.paths.archive), journalPath: sdcPath(context.packet.repository, context.paths.journal), dispositionPath: sdcPath(context.packet.repository, context.paths.disposition) });
      try { const returned = deps.onCustodyStage(event); if (returned !== undefined) sdcStop("SDC-SHAPE"); }
      catch { sdcStop("SDC-INTERRUPTED", "interrupted"); }
    }
  };
  try {
    context = sdcVerifyInternal(args, deps);
    if (context.journal?.value.step === "completed" && !context.physical.activePresent) {
      archiveRef = context.journal.value.archiveRef; dispositionRef = context.journal.value.dispositionRef; journalRef = context.journal.ref;
      return output("already-archived", "SDC-ALREADY-ARCHIVED");
    }
    stage("before-manifest-lock");
    return withSignedDescriptorCustodyManifestLock(args.rootDir, context.packet.session.sessionId, () => {
      context = sdcVerifyInternal(args, deps, true);
      stage("after-revalidation-before-journal");
      context = sdcVerifyInternal(args, deps, true);
      let journal = context.journal?.value ?? { schema: "pipeline.descriptor-custody-journal.v1", subjectSha256: context.subject, proofSha256: context.proofSha, repository: context.packet.repository, sessionId: context.packet.session.sessionId, descriptor: context.packet.descriptor, manifest: context.packet.manifest, authoritySha256: context.packet.authority.sha256, step: "prepared", archiveRef: null, dispositionRef: null, createdAt: context.clock, updatedAt: context.clock };
      journalRef = context.journal?.ref ?? null; archiveRef = journal.archiveRef; dispositionRef = journal.dispositionRef;
      const update = step => {
        journal = { ...journal, step, archiveRef, dispositionRef, updatedAt: (deps.now ?? (() => new Date().toISOString()))() };
        // Count every durable transaction write, even if its following readback interrupts.
        mutated = true; journalRef = sdcPublish(context.packet.repository, context.paths.journal, sdcCanonical(journal), journalRef);
      };
      if (!journalRef) { update("prepared"); stage("after-journal-prepared"); }
      if (!archiveRef) {
        mutated = true; archiveRef = sdcPublish(context.packet.repository, context.paths.archive, context.physical.bytes);
        update("archive-published"); stage("after-archive-published");
      }
      if (!dispositionRef) {
        mutated = true; dispositionRef = sdcPublish(context.packet.repository, context.paths.disposition, sdcCanonical(sdcDisposition(context.packet, context.subject, context.proofSha, args.anchor.keyReference, archiveRef, journal.createdAt)));
        update("disposition-published"); stage("after-disposition-published");
      }
      stage("before-active-remove");
      const fresh = sdcVerifyInternal(args, deps, true);
      if (fresh.physical.activePresent) {
        unlinkSync(fresh.physical.activePath); mutated = true; sdcFlushDirectory(dirname(fresh.physical.activePath));
        if (existsSync(fresh.physical.activePath)) sdcStop("SDC-DESCRIPTOR-CAS");
        update("active-removed"); stage("after-active-remove");
      }
      // Authenticate exact archive/disposition/prefix and all retained preimages again.
      sdcVerifyInternal(args, deps, true);
      update("completed"); stage("after-journal-complete");
      const complete = sdcVerifyInternal(args, deps, true);
      if (complete.journal?.value.step !== "completed" || complete.physical.activePresent) sdcStop("SDC-JOURNAL-CONFLICT");
      return output("archived", "SDC-ARCHIVED");
    }, { archivedDescriptorSha256: context.journal ? context.packet.descriptor.sha256 : null });
  } catch (error) { return output(error.sdcStatus ?? "refused", error.code?.startsWith("SDC-") ? error.code : "SDC-OBSERVATION-UNAVAILABLE"); }
}
