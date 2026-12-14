// SPDX-License-Identifier: SUL-1.0

/**
 * Hook, push, continuity and concurrent-session observation for the pipeline-start preflight.
 * Moved byte-exact out of scripts/pipeline-start-preflight.mjs (candidate 33 layer order: lib imports
 * only lib); the script keeps its command line and re-exports every name it exported before.
 */
import { spawnSyncClosed as spawnSync } from "./sync-process.mjs";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, lstatSync, opendirSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { projectContinuityAuthorityDrift } from "./continuity-authority-drift.mjs";
import { readState as readContinuityState } from "./continuity-status-core.mjs";
import { readAntigravityPhysicalJson } from "./antigravity-plugin-topology.mjs";
import { inspectSessionOwnerRuntime, listActiveSessionDescriptors } from "./worktree-lifecycle.mjs";
import { planInstall } from "./pre-push-hook-install-core.mjs";
import { MANDATORY_HOOK_IDS } from "./check-clone-provisioning-core.mjs";
import { resolveGitCommonDir } from "./guard-dispatch-budget-core.mjs";

export const CONCURRENT_SESSION_WARNING_SCHEMA = "pipeline.concurrent-session-warning.v1";

export const ANTIGRAVITY_HARD_ENFORCEMENT_SCHEMA = "pipeline.antigravity-hard-enforcement-observation.v1";

// NVA-ARMEDPROOF-1: the fail-closed status `observePipelineStartPreflight` reports
// (instead of "ready") when the runner is Antigravity and the hard-enforcement
// layer was not observed this session -- see the `status` computation there.
export const ANTIGRAVITY_HARD_ENFORCEMENT_NOT_OBSERVED_STATUS = "antigravity-hard-enforcement-not-observed";

// 30 minutes: generous enough to absorb a slow session start (network calls, a
// subagent dispatch chain, IDE/daemon warm-up) between the hook's own write and
// this preflight running, while still being short enough that a lock left over
// from an earlier, genuinely different session -- hours or days old -- reads as
// stale rather than as evidence about the CURRENT one. See
// observeAntigravityHardEnforcement's own doc comment for why a window is the
// accepted substitute for an exact session match here.
export const ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS = 30 * 60 * 1000;

const ANTIGRAVITY_HARD_ENFORCEMENT_WARNING =
  "pipeline-core: the Antigravity hard-enforcement layer (PreToolUse guard union) appears NOT " +
  "to have fired this session -- no freshly written session bootstrap lock was found under " +
  ".git/agent-pipeline/run/. This usually means the Antigravity CLI daemon could not resolve " +
  "`node` on its $PATH, so no hook process ever started this session. See GEMINI.md's " +
  "Prerequisites section for the known cause and workaround. This is observability only: it " +
  "does not and cannot make the enforcement layer fire.";

/**
 * Detects -- never fixes -- whether `antigravity-start-hint.mjs` (the
 * Antigravity `PreInvocation` hard-enforcement hook) fired at least once this
 * session, by looking for a freshly written session bootstrap lock under
 * `.git/agent-pipeline/run/session-<id>/requires-bootstrap.lock` -- the exact
 * literal path that hook writes inside its try block on every successful
 * firing (see its own source; `antigravity-pretool-guard.mjs`'s mandatory-
 * bootstrap hard block reads the identical path). backlog item
 * 2026-08-23-antigravity-hard-enforcement-layer-has-two-fail-open-paths.md,
 * "Candidate future direction": if the Antigravity daemon can never resolve
 * `node` on its `$PATH`, no hook process starts at all, so nothing inside a
 * hook can ever detect the gap -- this check runs from the bootstrap path
 * instead, which still executes even when every hook is inert.
 *
 * ANTIGRAVITY ONLY, BY DESIGN: the daemon/node-PATH fail-open this observes
 * is specific to that runner's background-daemon architecture (GEMINI.md
 * Prerequisites). Claude and Codex have no such daemon and no such gap --
 * the caller must gate the call itself on `runner === "antigravity"` rather
 * than relying on this function to no-op for other runners, so a Claude/Codex
 * bootstrap never even reaches this code path.
 *
 * SESSION IDENTITY GAP (deliberate, disclosed -- see
 * `runBootstrapScratchLifecycle`'s own doc comment above for the identical
 * limitation in a sibling mechanism): this preflight has no session id of its
 * own. A plain CLI bootstrap invocation reads no hook stdin, which is the only
 * place a session id is ever delivered here, so reliably matching "this exact
 * session's" lock file is not constructible from this call site. The accepted,
 * disclosed substitute is a freshness-window heuristic scanning EVERY
 * `session-<id>/requires-bootstrap.lock` under the run directory and taking the
 * single freshest mtime: within `freshWindowMs` of `now` counts as observed;
 * older (or absent entirely) reads exactly like "never fired," because a stale
 * lock from a different, already-ended session is not evidence about this one.
 *
 * FAIL-OPEN, NEVER THROWS: a detector ABOUT enforcement inertness that itself
 * crashes bootstrap would be strictly worse than the silent gap it exists to
 * surface. Every filesystem read here is wrapped so any unexpected failure
 * (run directory absent, unreadable, a raced/partial entry, a permissions
 * error) folds into "not observed" -- the same outcome a genuine absence
 * produces -- rather than propagating.
 *
 * VERSION BINDING (NVA-ARMEDPROOF-1): freshness alone is not proof. A lock
 * left behind by a plugin build that was since uninstalled or upgraded would
 * otherwise keep vouching for guards that are no longer installed -- the
 * proof must be bound to the exact build it proves, not merely to a recent
 * point in time. Every candidate lock's own recorded `version` must equal
 * `currentVersion` (the caller's already-resolved build version -- see
 * `resolvePluginManifestVersion`, reused here rather than re-derived) or it
 * is treated exactly like an absent lock: it never contributes to
 * `freshestAgeMs`, and the scan continues to other session entries. A lock
 * with no version field at all (written by a pre-binding build) or
 * unparseable content matches nothing, by the same rule. This is an
 * ADDITIONAL necessary condition alongside the freshness window above,
 * never a replacement for it.
 *
 * FAIL-OPEN SCOPE IS UNCHANGED BY THE ABOVE: "never throws" describes this
 * function's own robustness only. What changed with version binding is the
 * CONSEQUENCE a caller attaches to `observed: false`
 * (`observePipelineStartPreflight`'s `status` computation is now fail-closed
 * for it) -- the observer itself still folds every failure (a bad read, a
 * malformed lock, an absent or mismatched version) into the same
 * `observed: false` it already produced for "never fired at all".
 */
const ANTIGRAVITY_SESSION_ID_RE = /^[A-Za-z0-9._-]{1,128}$/u;

export function observeAntigravityHardEnforcement({
  rootDir = process.cwd(),
  now = Date.now(),
  freshWindowMs = ANTIGRAVITY_HARD_ENFORCEMENT_FRESH_WINDOW_MS,
  readdir = boundedAntigravityRunEntries,
  stat = lstatSync,
  read = readFileSync,
  currentVersion = null,
  sessionId = null,
  env = process.env,
} = {}) {
  let freshestAgeMs = null;
  const mismatchedVersions = new Set();
  const inspectLock = (lockPath) => {
    const info = stat(lockPath);
    if (!info.isFile()) return null;
    const ageMs = now - info.mtimeMs;
    // A future mtime (clock skew, a corrupted filesystem) is never trusted
    // as evidence of freshness -- treated the same as no usable entry.
    if (ageMs < 0) return null;
    // Version binding: an entry whose lock does not name the CURRENT
    // build is skipped exactly like an absent lock (see doc comment
    // above) -- never counted towards `freshestAgeMs`.
    const recordedVersion = readAntigravityLockVersion(read, lockPath);
    if (recordedVersion !== currentVersion || typeof currentVersion !== "string" || currentVersion.trim() === "") {
      if (ageMs <= freshWindowMs && recordedVersion !== null && recordedVersion !== currentVersion && mismatchedVersions.size < 8) mismatchedVersions.add(recordedVersion);
      return null;
    }
    return ageMs;
  };
  try {
    // In a Git worktree `.git` is a pointer file: the private state lives under the Git common directory (C68 S1).
    const dotGit = resolve(rootDir, ".git");
    const gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(rootDir) ?? dotGit) : dotGit;
    const runDir = resolve(gitDir, "agent-pipeline", "run");
    const directSessionId = [sessionId, env?.ANTIGRAVITY_SESSION_ID, env?.ANTIGRAVITY_CONVERSATION_ID, env?.AGY_SESSION_ID, env?.ANTIGRAVITY_HOST_SESSION_ID]
      .find((value) => typeof value === "string" && ANTIGRAVITY_SESSION_ID_RE.test(value) && value !== "." && value !== "..") ?? null;
    if (directSessionId !== null) {
      try {
        const directAgeMs = inspectLock(resolve(runDir, `session-${directSessionId}`, "requires-bootstrap.lock"));
        if (directAgeMs !== null && directAgeMs <= freshWindowMs) {
          return {
            schema: ANTIGRAVITY_HARD_ENFORCEMENT_SCHEMA,
            observed: true,
            freshWindowMs,
            warning: null,
          };
        }
      } catch {
        // Absent or unreadable direct session lock falls back to bounded scan.
      }
    }
    const entries = readdir(runDir, { withFileTypes: true });
    if (entries.length > 256) throw new Error("AGY-LOCK-SCAN-BOUND");
    for (const entry of entries) {
      if (!entry?.isDirectory?.() || !entry.name.startsWith("session-")) continue;
      try {
        const ageMs = inspectLock(resolve(runDir, entry.name, "requires-bootstrap.lock"));
        if (ageMs !== null && (freshestAgeMs === null || ageMs < freshestAgeMs)) freshestAgeMs = ageMs;
      } catch {
        continue; // this one entry raced away or is unreadable; keep scanning the rest
      }
    }
  } catch {
    freshestAgeMs = null; // run directory absent, unreadable, or any other scan failure
  }
  const observed = freshestAgeMs !== null && freshestAgeMs <= freshWindowMs;
  return {
    schema: ANTIGRAVITY_HARD_ENFORCEMENT_SCHEMA,
    observed,
    freshWindowMs,
    warning: observed ? null : ANTIGRAVITY_HARD_ENFORCEMENT_WARNING,
    ...(!observed && mismatchedVersions.size > 0 ? { reason: "antigravity-lock-version-mismatch", currentVersion, recordedVersions: [...mismatchedVersions].sort(), evidenceClass: "mutable-lock-metadata" } : {}),
  };
}

function boundedAntigravityRunEntries(path) {
  const dir = opendirSync(path), entries = [];
  try { let entry; while ((entry = dir.readSync()) !== null) { if (entries.length >= 256) throw new Error("AGY-LOCK-SCAN-BOUND"); entries.push(entry); } return entries; }
  finally { dir.closeSync(); }
}

function readAntigravityLockVersion(read, path) {
  try {
    const parsed = read === readFileSync ? readAntigravityPhysicalJson(path).value : JSON.parse(read(path, "utf8"));
    return typeof parsed?.version === "string" && /^[A-Za-z0-9.+_-]{1,128}$/.test(parsed.version) ? parsed.version : null;
  } catch { return null; }
}

export const PRE_PUSH_HOOK_OBSERVATION_SCHEMA = "pipeline.pre-push-hook-observation.v1";

/**
 * NVA-PREPUSHVISIBLE-1 (2026-08-27, corrects NVA-PREPUSHOBSERVE-1's original design): the
 * `pre-push` git hook is an OFFER, not a requirement -- the PO decided it is opt-in and
 * escapable by design. A live bootstrap against a real repository under the ORIGINAL
 * (pre-correction) design reported the session non-ready and unworkable purely because the
 * hook was not installed, which was wrong. No state `observePrePushHookInstallation` returns
 * (absent, declined, present-but-not-ours-or-modified, installed-but-stale, or
 * installed-and-current) gates
 * readiness any more -- every one of them is carried in the result purely as an advisory
 * observation. The `PRE_PUSH_HOOK_NOT_INSTALLED_STATUS` constant this comment used to
 * document was removed along with the branch that produced it (see the `status` computation
 * in `observePipelineStartPreflight`) rather than left exported-but-unreachable dead code --
 * nothing in this codebase still imports or checks for that status string.
 */

// This installer script's own absolute, on-disk location -- resolved once, from THIS exact
// plugin copy, never a repo-relative guess (DoD (c)). pre-push-hook-install.mjs is a fixed
// sibling of the preflight script (both live directly under plugins/pipeline-core/scripts/);
// this core sits one directory over, in plugins/pipeline-core/lib/, hence `../scripts/`.
const PRE_PUSH_HOOK_INSTALLER_SCRIPT_PATH = fileURLToPath(new URL("../scripts/pre-push-hook-install.mjs", import.meta.url));

const PRE_PUSH_HOOK_PLUGIN_LIB_DIR = fileURLToPath(new URL("../lib", import.meta.url));

/** The exact command a human or agent runs to install the hook -- the installer's own
 * documented `--install` verb (pre-push-hook-install.mjs's CLI surface), resolved against the
 * repository actually being inspected. Never a hand-written shell line. */
function prePushHookInstallCommand(rootDir) {
  return {
    kind: "command",
    executable: process.execPath,
    argv: [PRE_PUSH_HOOK_INSTALLER_SCRIPT_PATH, "--install"],
    cwd: resolve(rootDir),
    mutation: true,
    requiresConfirmation: false,
  };
}

/**
 * Detects -- never fixes, never installs -- whether `pre-push-hook-install.mjs`'s generated
 * `pre-push` git hook is installed for `rootDir`'s repository and still matches what that
 * installer's own marker recorded, using ONLY that installer's existing read-only
 * `planInstall` surface (never a second, duplicated read of the hook/marker files itself).
 *
 * STATES `planInstall` ACTUALLY DISTINGUISHES, and how they map here (DoD (a) "state in your
 * report which states you found and which you surfaced"):
 *   - "ready-to-upgrade" (hook present, belongs to this installer, its content sha256 still
 *     matches the marker's recorded hash) -> "installed-and-current".
 *   - "ready" (no hook file exists at all yet) -> "absent".
 *   - "declined" (a human declined the onboarding offer and no hook was ever installed since
 *     -- pre-push-hook-install.mjs's own decline marker) -> "declined", carrying `declinedAt`
 *     so a session can see the choice was made and when. NVA-PREPUSHVISIBLE-1: a decline is
 *     an ANSWERED question, not an open defect -- it never gates readiness, exactly like
 *     every other state this function returns (see `observePipelineStartPreflight`'s `status`
 *     computation). `planInstall` checks hook-presence before the decline marker, so this
 *     branch is only ever reached when no hook is actually on disk -- an install after a
 *     decline is not a permanent refusal (pre-push-hook-install.mjs's own contract) and
 *     reports "installed-and-current" via the branch above, exactly like any other install.
 *   - "foreign-hook-present" (a hook exists but there is no marker for it, the marker is
 *     unreadable/unparseable, or the hook's content no longer matches the marker's recorded
 *     hash) -> "present-but-not-ours-or-modified". `readMarker` (pre-push-hook-install.mjs)
 *     already folds an unreadable marker AND a malformed marker into "no marker" -- both
 *     degenerate inputs surface through this exact same branch, not a separate one.
 *   - "repository-unresolved" (no git directory resolvable at all, e.g. `rootDir` is not a
 *     git repository) -> "repository-unresolved", surfaced here as ITS OWN state rather than
 *     folded into "absent": no repository exists to hold a hook, so nothing about push
 *     enforcement was actually determined (unlike "absent", which IS a determination).
 *
 * NEVER GATES READINESS (NVA-PREPUSHVISIBLE-1): the hook is an offer, not a requirement --
 * every state this function returns is carried by `observePipelineStartPreflight` as a purely
 * advisory observation and never changes `status`/exit code. See that function's own wiring
 * comment.
 *
 * NEVER THROWS: an unexpected exception from `planInstallFn` (never observed from the real,
 * documented-read-only `planInstall`, but guarded here anyway) folds into
 * "repository-unresolved" -- the same "nothing was determined" outcome a genuine absence of a
 * repository already produces, never a crash. NEVER MUTATES OR INSTALLS ANYTHING: this
 * function only reads, via `planInstall`'s own read-only surface.
 */
export function observePrePushHookInstallation({
  rootDir = process.cwd(),
  pluginLibDir = PRE_PUSH_HOOK_PLUGIN_LIB_DIR,
  planInstallFn = planInstall,
} = {}) {
  let plan;
  try {
    plan = planInstallFn({ rootDir, pluginLibDir });
  } catch {
    plan = null;
  }
  if (!plan || plan.status === "repository-unresolved") {
    return { schema: PRE_PUSH_HOOK_OBSERVATION_SCHEMA, state: "repository-unresolved", installed: false, installCommand: null };
  }
  if (plan.status === "ready-to-upgrade" && plan.current === true) {
    return { schema: PRE_PUSH_HOOK_OBSERVATION_SCHEMA, state: "installed-and-current", installed: true, installCommand: null };
  }
  if (plan.status === "ready-to-upgrade") {
    return {
      schema: PRE_PUSH_HOOK_OBSERVATION_SCHEMA,
      state: "installed-but-stale",
      code: "HOOK-SNAPSHOT-STALE",
      installed: false,
      detail: "the pipeline-owned hook is intact but bound to an older plugin distribution; run the installer update",
      installCommand: prePushHookInstallCommand(rootDir),
    };
  }
  if (plan.status === "foreign-hook-present") {
    return {
      schema: PRE_PUSH_HOOK_OBSERVATION_SCHEMA,
      state: "present-but-not-ours-or-modified",
      installed: false,
      detail: plan.detail ?? null,
      installCommand: prePushHookInstallCommand(rootDir),
    };
  }
  if (plan.status === "declined") {
    return {
      schema: PRE_PUSH_HOOK_OBSERVATION_SCHEMA,
      state: "declined",
      installed: false,
      declinedAt: plan.declinedAt,
      installCommand: prePushHookInstallCommand(rootDir),
    };
  }
  // plan.status === "ready": the hook path does not exist yet.
  return {
    schema: PRE_PUSH_HOOK_OBSERVATION_SCHEMA,
    state: "absent",
    installed: false,
    installCommand: prePushHookInstallCommand(rootDir),
  };
}

export const PRE_PUSH_HOOK_UNSEEN_REMOTE_PUSH_SCHEMA = "pipeline.pre-push-hook-unseen-remote-push.v1";

/**
 * NVA-PREPUSHVISIBLE-1 (c): a push the installed hook never evaluated becomes visible by
 * comparing the current branch's remote-tracking ref (`@{u}`) against the hook's own durable
 * per-push record (`<git-common-dir>/agent-pipeline/pre-push-hook/log.jsonl`, appended by
 * every push the INSTALLED hook actually evaluates -- see pre-push-hook-install.mjs's
 * `renderImpl`/`recordLog`). A remote-tracking ref whose commit has no matching `commit`
 * field anywhere in that log is what a push the hook never saw looks like from here.
 *
 * CAREFUL AND HONEST BY DESIGN, NOT ACCUSATORY: the exact same absence is produced by (1) a
 * human operator's `git push --no-verify`, (2) a perfectly legitimate push made from another
 * clone or another machine that never had this hook installed, and (3) any push made before
 * this hook was ever installed here at all. This function reports what it observed --
 * "unseen" -- never what someone did; the caller/report layer is responsible for keeping that
 * distinction in its own wording (see this task's briefing).
 *
 * NEVER GATES READINESS: like every other pre-push-hook observation (NVA-PREPUSHVISIBLE-1),
 * this is evidence for a human, not a gate -- `observePipelineStartPreflight` carries it in
 * the result and never lets it change `status` or the exit code.
 *
 * "NOT-CHECKED" IS THE FAIL-OPEN DEFAULT for every case this function cannot positively
 * resolve: no remote-tracking ref configured for the current branch (never on a branch, no
 * upstream set), no git-common-dir resolvable at all, or no log file present yet (a
 * repository that never had the hook installed has nothing to compare against). None of these
 * are reported as "unseen" -- a repository with no log at all must never be reported as if
 * every one of its pushes bypassed something that was never there to bypass in the first
 * place. A malformed individual log LINE is skipped and never invalidates the rest of the
 * log, mirroring `parseRefUpdates`'s own "ignored, never fabricated" discipline.
 *
 * NEVER THROWS, NEVER MUTATES: every git/file operation is wrapped; any unexpected failure
 * folds into "not-checked", the same outcome a genuine absence already produces.
 */
export function observeUnseenPushToRemote({ rootDir = process.cwd() } = {}) {
  const notChecked = { schema: PRE_PUSH_HOOK_UNSEEN_REMOTE_PUSH_SCHEMA, state: "not-checked" };
  try {
    const run = (args) => {
      const result = spawnSync("git", args, { cwd: rootDir, encoding: "utf8", timeout: 10000 });
      return result.status === 0 && typeof result.stdout === "string" ? result.stdout.trim() : null;
    };
    const commonDir = run(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    if (!commonDir) return notChecked;
    const upstream = run(["rev-parse", "--symbolic-full-name", "@{u}"]);
    if (!upstream) return notChecked; // no branch, or no upstream configured
    const remoteCommit = run(["rev-parse", "@{u}"]);
    if (!remoteCommit) return notChecked;
    const logPath = resolve(commonDir, "agent-pipeline", "pre-push-hook", "log.jsonl");
    let raw;
    try {
      raw = readFileSync(logPath, "utf8");
    } catch {
      return notChecked; // no log at all -- nothing to compare against, never "unseen"
    }
    const seenCommits = new Set();
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed);
        if (typeof entry?.commit === "string" && entry.commit !== "") seenCommits.add(entry.commit);
      } catch {
        continue; // one malformed line never invalidates the rest of the log
      }
    }
    return {
      schema: PRE_PUSH_HOOK_UNSEEN_REMOTE_PUSH_SCHEMA,
      state: seenCommits.has(remoteCommit) ? "seen" : "unseen",
      remoteRef: upstream,
      commit: remoteCommit,
    };
  } catch {
    return notChecked;
  }
}

const CONTINUITY_DRIFT_MAX_SOURCE_BYTES = 64 * 1024 * 1024;

/**
 * SHA-256 of one repo-relative regular file, or null when it cannot be observed. The same
 * physical-file rules the State `inspect` verb applies to the digests continuity records (no
 * absolute or dot-segment path, no symlink or junction on the way, a single-link regular file,
 * unchanged across the read), so bootstrap and `inspect` agree on what "unobservable" means.
 * Never throws and never echoes a path or an error text.
 */
function observeContinuitySourceSha256(rootDir, relativePath) {
  if (typeof relativePath !== "string" || relativePath.length < 1 || relativePath.length > 240
    || isAbsolute(relativePath) || relativePath.includes("\\") || relativePath.includes("\0")) return null;
  const parts = relativePath.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  try {
    let cursor = realpathSync(resolve(rootDir));
    for (const part of parts) {
      cursor = resolve(cursor, part);
      if (lstatSync(cursor).isSymbolicLink()) return null;
    }
    const before = lstatSync(cursor);
    if (!before.isFile() || before.nlink !== 1 || before.size > CONTINUITY_DRIFT_MAX_SOURCE_BYTES) return null;
    const bytes = readFileSync(cursor);
    const after = lstatSync(cursor);
    if (!after.isFile() || after.isSymbolicLink() || after.nlink !== 1 || before.dev !== after.dev
      || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs
      || bytes.length !== after.size) return null;
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return null;
  }
}

/**
 * ALF-C-N1-02C (item pipeline.forensics-and-audit-evidence-not-reconstructable, Acceptance
 * "Bootstrap ... compare continuity source digests with the checkout and surface drift"): the
 * recorded continuity PRD/Spec digests are compared with the bytes now in the checkout, reusing the
 * projection the State `inspect` verb already emits (`continuityAuthorityDrift`). The result is a
 * typed ADVISORY only: it is returned solely when a recorded digest differs from, or cannot be
 * compared with, the checkout; it never influences `status`, `nextAction` or the exit code, and a
 * project without a State, without continuity, with a malformed continuity object, or with no
 * drift reports nothing at all (an absent key, so every existing envelope keeps its key set).
 * Fail-open on every fault: a bootstrap must not fail because this observation could not run.
 */
export function observeContinuityAuthorityDrift({
  rootDir,
  readStateFn = readContinuityState,
  observeSha256 = (relativePath) => observeContinuitySourceSha256(rootDir, relativePath),
} = {}) {
  try {
    const read = readStateFn(rootDir);
    const continuity = read?.status === "ok" ? read.state?.continuity : null;
    if (continuity === null || typeof continuity !== "object" || Array.isArray(continuity)) return null;
    for (const role of ["prd", "spec"]) {
      const recorded = continuity.authority?.[role];
      if (typeof recorded?.path !== "string" || typeof recorded.sha256 !== "string") return null;
    }
    const projection = projectContinuityAuthorityDrift(continuity, observeSha256);
    return projection.status === "drift" ? { ...projection, advisory: true } : null;
  } catch {
    return null;
  }
}

/**
 * Best-effort, read-only scan for another LIVE session already registered
 * under the SAME physical repository root as `startPath` -- the cheap,
 * PO-requested mitigation for A-AC-01's ordering-ambiguity risk, which only
 * matters when two agent sessions genuinely operate concurrently in the same
 * local checkout (a different branch/worktree/clone resolves to a different
 * physical repository root and is out of scope here, already handled
 * elsewhere). This never fails/blocks bootstrap: every uncertain outcome --
 * no repository at `startPath`, no descriptors registered, a malformed
 * descriptor, any read error -- degrades to `null`, never a thrown error and
 * never a false positive.
 *
 * Only a REAL, currently-running owner process (`inspectSessionOwnerRuntime`
 * status "live") on a session other than `currentSessionId` counts. A
 * stale/orphaned descriptor ("not-live"/"reused") or an inconclusive read
 * ("unavailable"/"unobserved") is never treated as a positive warning --
 * exactly the false-positive class the PO explicitly does not want (a stale
 * descriptor or a human reading in a second terminal must never warn).
 *
 * The returned object exposes nothing beyond what `inspectSessionOwnerRuntime`
 * already exposes for that other session (sessionId, descriptorSha256,
 * status) -- no nonce, no PID, no process-start identity, no conversation
 * data (see that function's own docstring for the same guarantee).
 */
export function observeConcurrentSessionWarning({
  startPath,
  currentSessionId = null,
  listDescriptors = listActiveSessionDescriptors,
  inspectOwner = inspectSessionOwnerRuntime,
} = {}) {
  let descriptors;
  try {
    descriptors = listDescriptors(startPath);
  } catch {
    return null;
  }
  for (const descriptor of descriptors) {
    if (descriptor.sessionId === currentSessionId) continue;
    let owner;
    try {
      // `probableLiveness` opts this ADVISORY caller into the spawn-free native-Windows check (pid exists +
      // same host boot minute); no other caller of inspectSessionOwnerRuntime opts in.
      owner = inspectOwner(startPath, descriptor.sessionId, {
        expectedDescriptorSha256: descriptor.descriptorSha256,
        probableLiveness: true,
      });
    } catch {
      continue;
    }
    if (owner.status === "live") {
      return {
        schema: CONCURRENT_SESSION_WARNING_SCHEMA,
        sessionId: owner.sessionId,
        descriptorSha256: owner.descriptorSha256,
        status: owner.status,
        // Only the probable (no process start identity) case carries these two keys, so the Linux
        // warning keeps its exact four-key shape. A reused pid within one boot cannot be ruled out.
        ...(owner.probable === true
          ? { probable: true, message: "another session in this repository is probably live: its owner process exists and the host has not rebooted since it registered (advisory; a reused process id within one boot cannot be ruled out)" }
          : {}),
      };
    }
  }
  return null;
}

/**
 * ALF-C-C6G4-F2 (AC-179): the typed HOOK-SNAPSHOT-STALE code for EVERY stale mandatory hook (pre-commit, commit-msg),
 * naming the hook, exactly as the pre-push observation does. Detection only: it never changes `status` or `nextAction`.
 */
export function staleMandatoryHookSnapshots(cloneProvisioning, { cwd = process.cwd() } = {}) {
  const checks = Array.isArray(cloneProvisioning?.checks) ? cloneProvisioning.checks : [];
  // C72 W1-I (B2): the entry says "refresh hooks" in its own words and carries the one command (the hook's own refusal prints the same one), so a status that reads as
  // onboarding invalid still names the repair. A Goldfish or Critic gets the message without the command (scopePreflightToRole).
  const refreshCommand = `node "${resolve(PRE_PUSH_HOOK_PLUGIN_LIB_DIR, "..", "scripts", "refresh-mandatory-hooks.mjs")}" --root "${resolve(cwd)}"`;
  return MANDATORY_HOOK_IDS
    .filter((id) => checks.some((entry) => entry?.id === id && entry.status === "refresh"))
    .map((id) => {
      const hook = id.replace(/-hook$/u, "");
      return { code: "HOOK-SNAPSHOT-STALE", id, hook, message: `refresh hooks: the ${hook} git hook is bound to an older plugin snapshot than the loaded plugin; the coordinator runs the one refresh command once and repeats the refused step (bypassing the hook is forbidden)`, refreshCommand };
    });
}

/**
 * HOOKREFRESH (Rulings 67 and 70): turn a stale mandatory hook into an enforced, typed refresh. It applies
 * only to an Elephant session (every role except "goldfish" and "critic") whose base status is already
 * `ready` -- the same precondition as `applyMandatoryHookGate` -- or (C30J-J24) the soft `plugin-refresh-required`
 * caused only by the version mismatch (`softVersionMismatchOnly`), where the same action is offered and the status stays soft.
 * Exactly one readback shape qualifies: a ready mandatory-hook
 * report with stale hooks (status becomes `hook-refresh-required`, which the exit-code allowlist does not
 * list, so it exits non-zero). A stale hook next to a missing one is NOT a second shape (Ruling 84 F1): that mix
 * is `provisioning-required` first (the coordinator installs the missing hook), and only the ready state it
 * leaves behind is refreshed. The advisory pre-push hook never changes the status; it is only listed in
 * `refreshes` when it is stale beside a mandatory one. Anything else is returned unchanged.
 */
export function planMandatoryHookRefresh({ role, baseStatus, softVersionMismatchOnly = false, gatedStatus, cloneProvisioning, mandatoryHookReadiness, pluginRoot, cwd, executionBoundary }) {
  const unchanged = { status: gatedStatus, action: null };
  // C30J-J24: the soft `plugin-refresh-required` whose ONLY cause is the version mismatch gets the same one typed action
  // (derived from the same inputs as `status`, nothing stored); its status stays soft. Any other soft cause, any other base
  // status and the Goldfish/Critic roles return unchanged.
  const softOffer = baseStatus === "plugin-refresh-required" && softVersionMismatchOnly === true;
  if (role === "goldfish" || role === "critic" || (baseStatus !== "ready" && !softOffer)) return unchanged;
  const staleReady = mandatoryHookReadiness?.status === "ready"
    && Array.isArray(mandatoryHookReadiness.refreshAvailable)
    && mandatoryHookReadiness.refreshAvailable.length > 0;
  if (!staleReady) return unchanged;
  const refreshes = (Array.isArray(cloneProvisioning?.checks) ? cloneProvisioning.checks : [])
    .filter((entry) => entry?.status === "refresh" && typeof entry.id === "string" && entry.id.endsWith("-hook"))
    .map((entry) => entry.id)
    .sort();
  return {
    status: softOffer ? gatedStatus : "hook-refresh-required",
    action: {
      kind: "command",
      executable: process.execPath,
      argv: [resolve(pluginRoot, "scripts/refresh-mandatory-hooks.mjs"), "--root", resolve(cwd)],
      mutation: true,
      requiresConfirmation: true,
      executionBoundary,
      expected: { schema: "pipeline.mandatory-hook-refresh.v1", status: "ready" },
      refreshes,
    },
  };
}
