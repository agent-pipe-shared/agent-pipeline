// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-4-core" (layer 3), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHmac, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, uptime } from "node:os";
import { observeWindowsProcessIdentity } from "./windows-process-identity.mjs";
import { basename, dirname, join } from "node:path";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { HumanGuardOverrideError, fail } from "./human-guard-override-patch-core.mjs";
import { AUDIT_HEAD_SCHEMA, AUDIT_LOCK_SCHEMA, AUDIT_REPAIR_PREIMAGE_SCHEMA, AUDIT_SCHEMA, AUDIT_STATE_SCHEMA, NATIVE_PLAN_SCHEMA, PLAN_SCHEMA, SAFE_ID, SHA256, canonical, exactKeys, key, object, readJson, safePrivateFile, sha, writeAtomic } from "./human-guard-override-c34-1-core.mjs";
import { authorSourceRoot, nativeTargetsValid, persistedDenialsValid } from "./human-guard-override-c34-2-core.mjs";
import { AUDIT_LOCK_RECOVERY_FILE, planPath, procStart } from "./human-guard-override-c34-3-core.mjs";

// ---------------------------------------------------------------------------------
// Part A (design doc §1.4): the persisted plan store. Keyed by (requestSha256,
// authorSourceRoot) -- design doc §1.7's own flagged keying requirement, since
// authorSourceRoot changes mode/sourceRoot in the payload. The file name is a
// digest of the KEY, not of the plan's content (unlike requests, whose file name
// IS the content digest) -- self-consistency is instead checked via the embedded
// `planSha256` field, exactly the same trust tier `requestSha256` already gives
// requests: owner-private-directory protection, not an audit-key HMAC (a tampered
// plan cannot widen authority beyond what the arm-time freshness re-check in
// armTimeFreshnessCheck() below still allows against LIVE state).
// ---------------------------------------------------------------------------------
const PLAN_KEYS = [
  "schema",
  "status",
  "root",
  "requestSha256",
  "plugin",
  "repository",
  "toolName",
  "toolInputSha256",
  "commandClass",
  "externalReadOnly",
  "denials",
  "policy",
  "preview",
  "eligiblePaths",
  "mode",
  "authorSourceRoot",
  "expiresAt",
  "planSha256",
];

export function validatedPlan(path, value = readJson(path)) {
  const core = Object.fromEntries(Object.entries(value).filter(([name]) => name !== "planSha256"));
  const native = value.schema === NATIVE_PLAN_SCHEMA;
  if (!exactKeys(value, native ? [...PLAN_KEYS, "nativeTargets"] : PLAN_KEYS)
    || !(value.schema === PLAN_SCHEMA || native) || value.status !== "planned"
    || (native && !nativeTargetsValid(value.nativeTargets, value.eligiblePaths))
    || !SHA256.test(value.requestSha256 ?? "") || !SHA256.test(value.planSha256 ?? "")
    || typeof value.externalReadOnly !== "boolean"
    || !persistedDenialsValid(value)
    || sha(core) !== value.planSha256) {
    fail("HGO-PLAN", "persisted override plan is invalid");
  }
  return value;
}

/** Returns the persisted plan for (requestSha256, authorSourceRoot), or null if none exists yet. */
export function readPersistedPlan(paths, requestSha256, authorSourceRoot) {
  const path = planPath(paths, requestSha256, authorSourceRoot);
  if (!existsSync(path)) return null;
  const persisted = validatedPlan(path);
  if (persisted.requestSha256 !== requestSha256) fail("HGO-PLAN", "persisted override plan does not match its request");
  return persisted;
}

/**
 * `planned.expiresAt` freezes at plan first-creation (`payload.expiresAt =
 * request.expiresAt` in planHumanGuardOverride()) and is never re-checked between
 * then and an arm call -- but an arm call can happen much later, after an external
 * signature ceremony that itself takes real wall-clock time. Both arming routes
 * (authorizeHumanGuardOverride()'s chat-mode activation and
 * authorizeHumanGuardOverrideBySignature()'s signed path) must refuse here, before
 * ever building `capabilityCore`, or a capability is armed already past its own
 * expiry -- observed live 2026-08-28 (`authorizedAt` sixteen minutes after
 * `expiresAt`; backlog/items/2026-08-28-an-expired-override-is-armed-instead-of-
 * refused.md). consumeHumanGuardOverride() already refuses an expired capability at
 * consumption (its own `expired` check below); this closes the window one step
 * earlier, where the human is still in the loop, without weakening that later
 * check -- both stay armed. Mirrors assertRequestNotExpired()'s shape and error
 * code; only which frozen timestamp is being compared differs.
 */
export function assertPlanNotExpired(planned, nowMs, refreezeHint = "") {
  if (new Date(planned.expiresAt).getTime() > nowMs) return;
  // C72 W2-E (B8): a lapsed window is not discarded. The request is kept and is refrozen, in a new window, for the same action; the new plan changes every digest the earlier signature was made over, so that signature
  // stays unusable and the PO signs the new request. This check itself never mutates (a retry with the same plan inside its own window still arms); the CLI performs the refreeze (scripts/guard-human-override.mjs).
  fail(
    "HGO-EXPIRED",
    "override plan window has closed; the request is kept, not discarded: refreeze it in a new window for the same action; the earlier signature stays unusable and the PO signs the new request before "
      + `retrying authorize-by-signature${refreezeHint}`,
  );
}

/**
 * The identical, unconditional narrow drift gate design doc §1.4 steps 1 and 6 both
 * enforce against the frozen `request`: `fingerprintSha256` and `policyIdentity`
 * only -- never `statusSha256`/`head`/`tree`/`state`, and never `pluginIdentity`
 * (which is not compared here at all; see armTimeFreshnessCheck() for why the
 * override machinery's own code identity is instead re-verified only at arm time).
 *
 * Two narrow amendments (VFX3-HGO merge reconciliation, NVA-HGOHEAD-1 /
 * NVA-BL-20 F5): the narrowing above exists to let ORDINARY, benign repository
 * churn (an unrelated commit landing, a ledger append) pass without spurious
 * drift -- it was never meant to erase the two cases below, which are not
 * ordinary churn but a change in the very thing this gate exists to bind:
 * (1) `head === null` (unborn HEAD) is a sentinel for "no history to compare
 * against yet", not an ordinary value among others -- a repository gaining its
 * first commit between record and plan/refreeze is a genuine identity
 * transition, always compared regardless of mode (for `global-plugin-install`
 * requests `head` is always `null` on both sides, so this stays a no-op there).
 * (2) for `global-plugin-install` requests, `repository.statusSha256` IS the
 * Codex-marketplace-registration observation this mode exists to attest --
 * unlike ordinary `statusSha256` (git status, deliberately ignored above), it
 * carries no benign-churn case, so it is compared in full, never narrowed.
 */
export function assertNoRequestDrift(repository, policy, request, { isLocalPluginInstall = false } = {}) {
  const unbornTransitioned = (repository.head === null) !== (request.repository.head === null);
  const marketplaceDrifted = isLocalPluginInstall
    && repository.statusSha256 !== request.repository.statusSha256;
  if (repository.fingerprintSha256 !== request.repository.fingerprintSha256
    || canonical(policy) !== canonical(request.policy)
    || unbornTransitioned
    || marketplaceDrifted) {
    fail("HGO-DRIFT", "override request preimage drifted");
  }
}

// The audit-lock host seam (T90-F, Ruling 111). An audit-lock owner is judged against "the
// host": its platform, hostname, boot identity and a pid probe. Everything the verdict reads
// from the machine goes through this one object, so a caller can stand in for another
// machine by passing `dependencies.auditLockHost` to acquireAuditLock. With nothing injected
// every member is the real host. All members are optional:
//   platform       string               default process.platform
//   hostname       string               default os.hostname()
//   bootId         string               a ready boot identity; wins over uptime and /proc
//   uptimeSeconds  number               win32 only; with nowMs it derives the boot minute
//   nowMs          number               default Date.now()
//   pidAlive       (pid) => boolean     default process.kill(pid, 0); false only for ESRCH
//   processIdentity (pid) => observation default fixed native Windows process start query
// The Linux branch still reads /proc/<pid>/stat for the process start time, so injecting
// platform "linux" on a host without /proc is unsupported.
const WIN32_BOOT_MINUTE = /^[0-9]{1,15}$/u;

// A win32 boot time is `now - uptime` floored to the minute, and that estimate wobbles by up
// to about a second between two reads, so a boot time near a minute edge can floor to
// adjacent minutes in the owner's write and the reader's check. Judging such a live owner
// dead would steal a live lock, so adjacent minutes count as the same boot. A reboot moves
// the boot time by at least the previous uptime, far beyond this.
const WIN32_BOOT_MINUTE_TOLERANCE = 1;

function defaultPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    if (error?.code === "EPERM") return true;
    throw error;
  }
}

function win32BootMinute(nowMs, uptimeSeconds) {
  if (!Number.isFinite(nowMs) || !Number.isFinite(uptimeSeconds) || uptimeSeconds < 0) return "unavailable";
  const minute = Math.floor((nowMs - uptimeSeconds * 1000) / 60000);
  return Number.isSafeInteger(minute) && minute > 0 ? String(minute) : "unavailable";
}

export function resolveAuditLockHost(injected) {
  if (injected !== undefined && !object(injected)) {
    fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock host seam is invalid");
  }
  const seam = injected ?? {};
  if ((seam.platform !== undefined && typeof seam.platform !== "string")
    || (seam.hostname !== undefined && typeof seam.hostname !== "string")
    || (seam.bootId !== undefined && typeof seam.bootId !== "string")
    || (seam.uptimeSeconds !== undefined && typeof seam.uptimeSeconds !== "number")
    || (seam.nowMs !== undefined && typeof seam.nowMs !== "number")
    || (seam.pidAlive !== undefined && typeof seam.pidAlive !== "function")
    || (seam.processIdentity !== undefined && typeof seam.processIdentity !== "function")) {
    fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock host seam is invalid");
  }
  const platform = seam.platform ?? process.platform;
  return {
    platform,
    hostId: () => (seam.hostname ?? hostname()).toLowerCase(),
    bootId: () => {
      if (seam.bootId !== undefined) return seam.bootId.trim().toLowerCase();
      if (platform === "linux") return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim().toLowerCase();
      if (platform === "win32") return win32BootMinute(seam.nowMs ?? Date.now(), seam.uptimeSeconds ?? uptime());
      return "unavailable";
    },
    pidAlive: seam.pidAlive ?? defaultPidAlive,
    processIdentity: seam.processIdentity ?? ((pid) => observeWindowsProcessIdentity({ pid })),
  };
}

export function localAuditLockOwner(host = resolveAuditLockHost()) {
  const hostId = host.hostId();
  const linux = host.platform === "linux";
  const bootId = host.bootId();
  if (!SAFE_ID.test(hostId) || !SAFE_ID.test(bootId)) {
    fail("HGO-AUDIT-LOCK-AMBIGUOUS", "audit lock host identity is unavailable");
  }
  return {
    platform: host.platform,
    hostId,
    bootId,
    pid: process.pid,
    processStart: linux ? procStart(process.pid) : host.platform === "win32"
      ? windowsAuditProcessIdentity(process.pid, host)?.processStart ?? "unavailable" : "unavailable",
    nonce: randomBytes(16).toString("hex"),
  };
}

function auditLockRecord(secret, owner, purpose) {
  const core = { schema: AUDIT_LOCK_SCHEMA, purpose, owner };
  return { ...core, mac: createHmac("sha256", secret).update(canonical(core)).digest("hex") };
}

function auditLockBytes(record) {
  return Buffer.from(`${JSON.stringify(record)}\n`, "utf8");
}

function lockIdentity(path, bytes = null) {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || ![1, 2].includes(info.nlink)) {
    fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock inode is unsafe");
  }
  if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
    fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock permissions are unsafe");
  }
  if (process.platform === "win32" && assessWindowsPrivatePath(path).status !== "secure") {
    fail("HGO-DACL", "audit lock DACL is not owner-private");
  }
  let publicationTwin = null;
  if (info.nlink === 2) {
    const prefix = `${basename(path)}.publish.`;
    const siblings = readdirSync(dirname(path), { withFileTypes: true });
    if (siblings.length > 256) fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock directory exceeds the recovery bound");
    const matches = siblings.filter((entry) => entry.isFile() && !entry.isSymbolicLink()
      && entry.name.startsWith(prefix) && entry.name.endsWith(".tmp"))
      .map((entry) => join(dirname(path), entry.name))
      .filter((candidate) => {
        try {
          const twin = lstatSync(candidate);
          return twin.isFile() && !twin.isSymbolicLink() && twin.nlink === 2
            && String(twin.dev) === String(info.dev) && String(twin.ino) === String(info.ino);
        } catch { return false; }
      });
    if (matches.length !== 1) fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock publication twin is ambiguous");
    publicationTwin = matches[0];
  }
  const actual = readFileSync(path);
  if (actual.length > 4096) fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock metadata exceeds its bound");
  if (bytes !== null && !actual.equals(bytes)) return null;
  return { dev: String(info.dev), ino: String(info.ino), bytes: actual, publicationTwin };
}

function finalizeInterruptedAuditLockPublication(path, identity) {
  if (identity.publicationTwin === null) return identity;
  let canonicalInfo;
  let twinInfo;
  try {
    canonicalInfo = lstatSync(path);
    twinInfo = lstatSync(identity.publicationTwin);
  } catch {
    fail("HGO-AUDIT-LOCK-CHANGED", "audit lock publication twin changed before recovery");
  }
  if (!canonicalInfo.isFile() || canonicalInfo.isSymbolicLink() || canonicalInfo.nlink !== 2
    || !twinInfo.isFile() || twinInfo.isSymbolicLink() || twinInfo.nlink !== 2
    || String(canonicalInfo.dev) !== identity.dev || String(canonicalInfo.ino) !== identity.ino
    || String(twinInfo.dev) !== identity.dev || String(twinInfo.ino) !== identity.ino
    || !readFileSync(path).equals(identity.bytes) || !readFileSync(identity.publicationTwin).equals(identity.bytes)) {
    fail("HGO-AUDIT-LOCK-CHANGED", "audit lock publication twin changed before recovery");
  }
  try { unlinkSync(identity.publicationTwin); }
  catch (error) { if (error?.code !== "ENOENT") fail("HGO-AUDIT-LOCK-CHANGED", "audit lock publication twin could not be removed"); }
  const finalized = lockIdentity(path, identity.bytes);
  if (finalized === null || finalized.dev !== identity.dev || finalized.ino !== identity.ino
    || finalized.publicationTwin !== null) {
    fail("HGO-AUDIT-LOCK-CHANGED", "audit lock changed while finalizing publication");
  }
  return finalized;
}

function sameLockIdentity(path, identity) {
  try {
    const current = lockIdentity(path, identity.bytes);
    return current !== null && current.dev === identity.dev && current.ino === identity.ino;
  } catch { return false; }
}

function readAuditLock(path, secret) {
  let identity;
  try { identity = lockIdentity(path); }
  catch (error) {
    if (error instanceof HumanGuardOverrideError) throw error;
    fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock metadata is unreadable");
  }
  if (identity.bytes.length === 0) fail("HGO-AUDIT-LOCK-LEGACY", "legacy empty audit lock requires manual disposition");
  let value;
  try { value = JSON.parse(identity.bytes.toString("utf8")); }
  catch { fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock metadata is malformed"); }
  if (!identity.bytes.equals(Buffer.from(`${JSON.stringify(value)}\n`, "utf8"))
    || !exactKeys(value, ["schema", "purpose", "owner", "mac"])
    || value.schema !== AUDIT_LOCK_SCHEMA || !SHA256.test(value.mac ?? "")
    || !["genesis", "existing", "recovery"].includes(value.purpose)
    || !object(value.owner)
    || !exactKeys(value.owner, ["platform", "hostId", "bootId", "pid", "processStart", "nonce"])
    || !SAFE_ID.test(value.owner.platform ?? "")
    || !SAFE_ID.test(value.owner.hostId ?? "") || !SAFE_ID.test(value.owner.bootId ?? "")
    || !Number.isSafeInteger(value.owner.pid) || value.owner.pid < 1
    || !SAFE_ID.test(value.owner.processStart ?? "")
    || !/^[a-f0-9]{32}$/u.test(value.owner.nonce ?? "")) {
    fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock metadata is malformed");
  }
  const core = { schema: value.schema, purpose: value.purpose, owner: value.owner };
  const expected = createHmac("sha256", secret).update(canonical(core)).digest("hex");
  if (value.mac !== expected) fail("HGO-AUDIT-LOCK-UNVERIFIED", "audit lock ownership authentication failed");
  return { record: value, identity: finalizeInterruptedAuditLockPublication(path, identity) };
}

function linuxAuditLockOwnerState(owner, host) {
  let localHost;
  let localBoot;
  try {
    localHost = host.hostId();
    localBoot = host.bootId();
  } catch { return "ambiguous"; }
  if (owner.hostId !== localHost) return "ambiguous";
  if (owner.bootId !== localBoot) return "dead";
  try { return procStart(owner.pid) === owner.processStart ? "live" : "dead"; }
  catch (error) { return error?.code === "ENOENT" ? "dead" : "ambiguous"; }
}

// Only a closed actual process observation contributes a Windows start identity.
// The dependency seam is methodological; it does not itself certify native evidence.
function windowsAuditProcessIdentity(pid, host) {
  let observed;
  try { observed = host.processIdentity(pid); } catch { return null; }
  if (!object(observed) || observed.pid !== pid) return null;
  if (observed.status === "absent" && exactKeys(observed, ["status", "pid"])) return observed;
  if (observed.status !== "present" || !exactKeys(observed, ["status", "pid", "processStart"])
    || typeof observed.processStart !== "string") return null;
  const match = /^win32-([1-9][0-9]{0,18})$/u.exec(observed.processStart ?? "");
  if (match === null || BigInt(match[1]) > 3155378975999999999n) return null;
  return observed;
}

// Original Windows acceptance: a live/reused/unverifiable present PID is ambiguous,
// including across boots. Boot-minute estimates alone cannot reclaim that PID's lock.
function win32AuditLockOwnerState(owner, host) {
  let localHost;
  try { localHost = host.hostId(); } catch { return "ambiguous"; }
  if (owner.hostId !== localHost) return "ambiguous";
  let present;
  try { present = host.pidAlive(owner.pid); } catch { return "ambiguous"; }
  if (present === false) return "dead";
  if (present !== true) return "ambiguous";
  const observed = windowsAuditProcessIdentity(owner.pid, host);
  if (observed?.status === "absent") return "dead";
  // Equal identity is still live; different identity is PID reuse. Neither is recoverable.
  return "ambiguous";
}

export function auditLockOwnerState(record, host = resolveAuditLockHost()) {
  if (record.owner.platform !== host.platform) return "ambiguous";
  if (host.platform === "linux") return linuxAuditLockOwnerState(record.owner, host);
  if (host.platform === "win32") return win32AuditLockOwnerState(record.owner, host);
  return "ambiguous";
}

// T90-F3 (Ruling 136): the recovery names the lock file relative to the directory that holds the
// store's `.git`, the main checkout root (also from a linked worktree, whose store is the main
// checkout's). The form is derived from the lock path alone, <common>/agent-pipeline/
// human-guard-overrides/<name>, never from the process cwd. When the common dir's basename is not
// `.git` (a separate git dir, a bare or submodule git dir) there is nothing the path can be
// relative to, so null. The result must also satisfy the renderer's closed file shape, so a
// recovery this module emits is one humanGuardAuditLockRecoveryLine can render.
function auditLockRecoveryFile(lockPath) {
  if (typeof lockPath !== "string" || lockPath === "") return null;
  const store = dirname(lockPath);
  const agentPipeline = dirname(store);
  if (basename(store) !== "human-guard-overrides" || basename(agentPipeline) !== "agent-pipeline") return null;
  if (basename(dirname(agentPipeline)) !== ".git") return null;
  const relativeFile = `.git/agent-pipeline/human-guard-overrides/${basename(lockPath)}`;
  return AUDIT_LOCK_RECOVERY_FILE.test(relativeFile) ? relativeFile : null;
}

// An ambiguous owner is a refusal only an attended human can resolve, so the refusal types
// the way out: the lock file (main-checkout-relative, see auditLockRecoveryFile) and the command
// that removes it. The message is kept as before; the recovery is a separate own property, and it
// is absent (no property at all) when the store's common dir is not named `.git`.
function ambiguousAuditLockRefusal(message, lockPath) {
  const error = new HumanGuardOverrideError("HGO-AUDIT-LOCK-AMBIGUOUS", message);
  const relativeFile = auditLockRecoveryFile(lockPath);
  if (relativeFile === null) return error;
  const win32 = process.platform === "win32";
  const quoted = win32
    ? `'${relativeFile.replaceAll("'", "''")}'`
    : `'${relativeFile.replaceAll("'", "'\\''")}'`;
  error.recovery = {
    files: [relativeFile],
    command: win32 ? `Remove-Item -LiteralPath ${quoted}` : `rm -- ${quoted}`,
  };
  return error;
}

function publishAuditLock(path, secret, purpose, dependencies = {}) {
  const record = auditLockRecord(secret, localAuditLockOwner(resolveAuditLockHost(dependencies.auditLockHost)), purpose);
  const bytes = auditLockBytes(record);
  const temporary = `${path}.publish.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  let fd;
  try {
    // Build the complete authenticated record under a unique private name.
    // Publishing with link(2) is create-only and atomic: a competing canonical
    // lock wins with EEXIST, while a killed publisher can leave only an
    // unreferenced temporary file, never an empty/partial canonical lock.
    fd = openSync(temporary, "wx", 0o600);
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    safePrivateFile(temporary);
    dependencies.afterTemporarySyncFn?.({ path, purpose, temporary });
    linkSync(temporary, path);
    dependencies.afterCanonicalLinkFn?.({ path, purpose, temporary });
    unlinkSync(temporary);
    safePrivateFile(path);
    const published = { path, record, identity: lockIdentity(path, bytes) };
    return published;
  } catch (error) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
    try { unlinkSync(temporary); } catch {}
    throw error;
  }
}

export function releaseOwnedAuditLock(lock) {
  if (!lock || !existsSync(lock.path) || !sameLockIdentity(lock.path, lock.identity)) return false;
  const quarantine = `${lock.path}.release.${process.pid}.${randomBytes(8).toString("hex")}`;
  renameSync(lock.path, quarantine);
  if (!sameLockIdentity(quarantine, lock.identity)) {
    // Never unlink a pathname that may be a replacement. Restore this inode
    // only if the canonical lock name is still free; otherwise quarantine is
    // retained as evidence and all later acquisition remains fail-closed.
    try { linkSync(quarantine, lock.path); unlinkSync(quarantine); } catch {}
    return false;
  }
  unlinkSync(quarantine);
  return true;
}

function clearAbandonedAuditRecovery(paths, secret, host) {
  if (!existsSync(paths.auditLockRecovery)) return;
  const observed = readAuditLock(paths.auditLockRecovery, secret);
  const state = auditLockOwnerState(observed.record, host);
  if (state === "live") fail("HGO-AUDIT-LOCK-RECOVERY-BUSY", "audit lock recovery is already active");
  if (state !== "dead") {
    throw ambiguousAuditLockRefusal("audit lock recovery owner state is ambiguous", paths.auditLockRecovery);
  }
  const quarantine = `${paths.auditLockRecovery}.dead.${process.pid}.${randomBytes(8).toString("hex")}`;
  try { renameSync(paths.auditLockRecovery, quarantine); }
  catch { fail("HGO-AUDIT-LOCK-CHANGED", "audit lock recovery guard changed during reclamation"); }
  if (!sameLockIdentity(quarantine, observed.identity)) {
    try { linkSync(quarantine, paths.auditLockRecovery); unlinkSync(quarantine); } catch {}
    fail("HGO-AUDIT-LOCK-CHANGED", "audit lock recovery guard replacement was quarantined");
  }
  unlinkSync(quarantine);
}

export function acquireAuditLock(paths, secret, dependencies = {}) {
  const purpose = dependencies.purpose ?? "existing";
  if (!["genesis", "existing"].includes(purpose)) {
    fail("HGO-AUDIT-LOCK-MALFORMED", "audit lock purpose is invalid");
  }
  const host = resolveAuditLockHost(dependencies.auditLockHost);
  clearAbandonedAuditRecovery(paths, secret, host);
  try {
    const lock = publishAuditLock(paths.auditLock, secret, purpose, dependencies);
    if (existsSync(paths.auditLockRecovery)) {
      releaseOwnedAuditLock(lock);
      fail("HGO-AUDIT-LOCK-RECOVERY-BUSY", "audit lock recovery raced acquisition");
    }
    return lock;
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }

  const observed = readAuditLock(paths.auditLock, secret);
  const ownerState = auditLockOwnerState(observed.record, host);
  if (ownerState === "live") fail("HGO-AUDIT-LOCKED", "audit ledger is busy");
  if (ownerState !== "dead") throw ambiguousAuditLockRefusal("audit lock owner state is ambiguous", paths.auditLock);
  if (observed.record.purpose !== purpose) {
    fail("HGO-AUDIT-LOCK-STATE", "audit lock purpose does not match the requested ledger state");
  }

  let recovery;
  try { recovery = publishAuditLock(paths.auditLockRecovery, secret, "recovery", dependencies); }
  catch (error) {
    if (error?.code === "EEXIST") fail("HGO-AUDIT-LOCK-RECOVERY-BUSY", "audit lock recovery is already active");
    throw error;
  }
  let acquired;
  const quarantine = `${paths.auditLock}.dead.${process.pid}.${randomBytes(8).toString("hex")}`;
  try {
    dependencies.afterRecoveryGuardFn?.();
    const current = readAuditLock(paths.auditLock, secret);
    if (!sameLockIdentity(paths.auditLock, observed.identity)
      || canonical(current.record) !== canonical(observed.record)
      || auditLockOwnerState(current.record, host) !== "dead") {
      fail("HGO-AUDIT-LOCK-CHANGED", "audit lock changed during recovery");
    }
    renameSync(paths.auditLock, quarantine);
    dependencies.afterQuarantineFn?.();
    if (!sameLockIdentity(quarantine, observed.identity)) {
      try { linkSync(quarantine, paths.auditLock); unlinkSync(quarantine); } catch {}
      fail("HGO-AUDIT-LOCK-CHANGED", "audit lock replacement was quarantined during recovery");
    }
    acquired = publishAuditLock(paths.auditLock, secret, purpose, dependencies);
    unlinkSync(quarantine);
    return { ...acquired, recovered: true };
  } finally {
    if (recovery) releaseOwnedAuditLock(recovery);
  }
}

function authenticatedAuditLedger(paths, secret) {
  safePrivateFile(paths.audit);
  const ledgerBytes = readFileSync(paths.audit);
  const text = ledgerBytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(ledgerBytes)
    || (text.length > 0 && !text.endsWith("\n"))) {
    fail("HGO-AUDIT", "audit ledger structure is invalid");
  }
  const entries = [];
  const endOffsets = [];
  let prior = "0".repeat(64);
  let byteOffset = 0;
  const lines = text.split("\n");
  lines.pop();
  for (const line of lines) {
    if (line === "") fail("HGO-AUDIT", "audit ledger structure is invalid");
    let entry;
    try { entry = JSON.parse(line); } catch { fail("HGO-AUDIT", "audit ledger is malformed"); }
    if (!exactKeys(entry, ["schema", "sequence", "previousMac", "event", "mac"])
      || entry.schema !== AUDIT_SCHEMA || entry.sequence !== entries.length + 1
      || entry.previousMac !== prior || !object(entry.event) || !SHA256.test(entry.mac)) {
      fail("HGO-AUDIT", "audit ledger structure is invalid");
    }
    const expected = createHmac("sha256", secret).update(canonical({
      schema: entry.schema,
      sequence: entry.sequence,
      previousMac: entry.previousMac,
      event: entry.event,
    })).digest("hex");
    if (entry.mac !== expected) fail("HGO-AUDIT", "audit ledger authentication failed");
    entries.push(entry);
    byteOffset += Buffer.byteLength(line, "utf8") + 1;
    endOffsets.push(byteOffset);
    prior = entry.mac;
  }
  return { entries, ledgerBytes, endOffsets };
}

export function auditHead(secret, entries, ledgerBytes) {
  const core = {
    schema: AUDIT_HEAD_SCHEMA,
    entries: entries.length,
    lastMac: entries.at(-1)?.mac ?? null,
    ledgerSha256: sha(ledgerBytes),
  };
  return {
    ...core,
    mac: createHmac("sha256", secret).update(canonical(core)).digest("hex"),
  };
}

function auditRepairPreimage(head, ledgerBytes, entries) {
  return {
    schema: AUDIT_REPAIR_PREIMAGE_SCHEMA,
    head,
    ledgerSha256: sha(ledgerBytes),
    ledgerEntries: entries.length,
  };
}

export function completedAuditRepair(ledger, secret, expectedPreimageSha256) {
  for (let index = ledger.entries.length - 1; index >= 0; index -= 1) {
    const event = ledger.entries[index].event;
    if (!exactKeys(event, [
      "type", "at", "repairPreimageSha256", "priorHeadEntries", "recoveredTailEntries",
    ]) || event.type !== "audit-repaired"
      || event.repairPreimageSha256 !== expectedPreimageSha256
      || !Number.isSafeInteger(event.priorHeadEntries) || event.priorHeadEntries < 0
      || !Number.isSafeInteger(event.recoveredTailEntries) || event.recoveredTailEntries <= 0
      || event.priorHeadEntries + event.recoveredTailEntries !== index) {
      continue;
    }
    const priorHeadEnd = event.priorHeadEntries === 0
      ? 0
      : ledger.endOffsets[event.priorHeadEntries - 1];
    const beforeRepairEnd = index === 0 ? 0 : ledger.endOffsets[index - 1];
    const priorHeadEntries = ledger.entries.slice(0, event.priorHeadEntries);
    const beforeRepairEntries = ledger.entries.slice(0, index);
    const priorHead = auditHead(
      secret,
      priorHeadEntries,
      ledger.ledgerBytes.subarray(0, priorHeadEnd),
    );
    const reconstructed = sha(auditRepairPreimage(
      priorHead,
      ledger.ledgerBytes.subarray(0, beforeRepairEnd),
      beforeRepairEntries,
    ));
    if (reconstructed === expectedPreimageSha256) return ledger.entries[index];
  }
  return null;
}

function validAuditHeadShape(head) {
  return exactKeys(head, ["schema", "entries", "lastMac", "ledgerSha256", "mac"])
    && head.schema === AUDIT_HEAD_SCHEMA
    && Number.isSafeInteger(head.entries) && head.entries >= 0
    && (head.lastMac === null || SHA256.test(head.lastMac))
    && SHA256.test(head.ledgerSha256)
    && SHA256.test(head.mac);
}

export function auditState(paths, secret) {
  const hasAudit = existsSync(paths.audit);
  const hasHead = existsSync(paths.auditHead);
  const terminal = (reason) => ({ schema: AUDIT_STATE_SCHEMA, status: "terminal-invalid", reason });
  if (hasAudit !== hasHead) return terminal("audit ledger/head presence is inconsistent");
  if (!hasAudit) return terminal("audit ledger/head are missing");

  let ledger;
  let head;
  try {
    ledger = authenticatedAuditLedger(paths, secret);
    head = readJson(paths.auditHead);
  } catch (error) {
    if (error instanceof HumanGuardOverrideError) return terminal(error.message);
    throw error;
  }
  if (!validAuditHeadShape(head)) return terminal("audit ledger head structure is invalid");
  const headCore = {
    schema: head.schema,
    entries: head.entries,
    lastMac: head.lastMac,
    ledgerSha256: head.ledgerSha256,
  };
  const authenticatedHeadMac = createHmac("sha256", secret).update(canonical(headCore)).digest("hex");
  if (head.mac !== authenticatedHeadMac) return terminal("audit ledger head authentication failed");

  const expectedCurrent = auditHead(secret, ledger.entries, ledger.ledgerBytes);
  if (canonical(head) === canonical(expectedCurrent)) {
    return {
      schema: AUDIT_STATE_SCHEMA,
      status: "valid",
      entries: ledger.entries.length,
      lastMac: ledger.entries.at(-1)?.mac ?? null,
      head,
      ledger,
    };
  }
  if (head.entries >= ledger.entries.length) return terminal("audit ledger head does not bind a strict ledger prefix");
  const prefixEnd = head.entries === 0 ? 0 : ledger.endOffsets[head.entries - 1];
  const prefixBytes = ledger.ledgerBytes.subarray(0, prefixEnd);
  const expectedPrefixHead = auditHead(secret, ledger.entries.slice(0, head.entries), prefixBytes);
  if (canonical(head) !== canonical(expectedPrefixHead)) {
    return terminal("audit ledger head does not authenticate the ledger prefix");
  }

  const currentPreimageSha256 = sha(auditRepairPreimage(head, ledger.ledgerBytes, ledger.entries));
  const last = ledger.entries.at(-1);
  let repairPreimageSha256 = currentPreimageSha256;
  let completionPending = false;
  if (last && exactKeys(last.event, [
    "type", "at", "repairPreimageSha256", "priorHeadEntries", "recoveredTailEntries",
  ]) && last.event.type === "audit-repaired"
    && SHA256.test(last.event.repairPreimageSha256)
    && last.event.priorHeadEntries === head.entries
    && last.event.recoveredTailEntries === ledger.entries.length - head.entries - 1
    && last.event.recoveredTailEntries > 0) {
    const beforeRepairBytes = ledger.ledgerBytes.subarray(0, ledger.endOffsets.at(-2) ?? 0);
    const beforeRepairEntries = ledger.entries.slice(0, -1);
    const reconstructed = sha(auditRepairPreimage(head, beforeRepairBytes, beforeRepairEntries));
    if (reconstructed === last.event.repairPreimageSha256) {
      repairPreimageSha256 = reconstructed;
      completionPending = true;
    }
  }
  return {
    schema: AUDIT_STATE_SCHEMA,
    status: "recoverable-torn-append",
    entries: ledger.entries.length,
    headEntries: head.entries,
    tailEntries: ledger.entries.length - head.entries,
    repairPreimageSha256,
    completionPending,
    head,
    ledger,
  };
}

export function publicAuditState(state) {
  const { head: _head, ledger: _ledger, ...result } = state;
  return result;
}

export function requireValidAuditState(paths, secret) {
  const state = auditState(paths, secret);
  if (state.status === "valid") return state;
  if (state.status === "recoverable-torn-append") {
    fail(
      "HGO-AUDIT",
      `audit ledger has a recoverable torn append (repairPreimageSha256=${state.repairPreimageSha256}); `
        + "run guard-human-override.mjs repair-audit --repo <absolute-root> "
        + `--preimage-sha256 ${state.repairPreimageSha256} --activate in an attended terminal`,
    );
  }
  fail("HGO-AUDIT", state.reason);
}

export function verifiedAuditEntries(paths, secret) {
  return requireValidAuditState(paths, secret).ledger.entries;
}

export function appendAudit(paths, event) {
  const hasAudit = existsSync(paths.audit);
  const hasHead = existsSync(paths.auditHead);
  const initialize = !hasAudit && !hasHead;
  if (hasAudit !== hasHead) fail("HGO-AUDIT", "audit ledger/head presence is inconsistent");
  const unauthenticatedLock = existsSync(paths.auditLock)
    ? paths.auditLock
    : (existsSync(paths.auditLockRecovery) ? paths.auditLockRecovery : null);
  if (initialize && !existsSync(paths.key) && unauthenticatedLock !== null) {
    const size = lstatSync(unauthenticatedLock).size;
    fail(size === 0 ? "HGO-AUDIT-LOCK-LEGACY" : "HGO-AUDIT-LOCK-UNVERIFIED",
      "an audit lock exists before authenticated genesis material");
  }
  const hadKey = existsSync(paths.key);
  const secret = key(paths, { create: initialize });
  if (initialize && hadKey) {
    if (!existsSync(paths.auditLock)) fail("HGO-AUDIT", "audit ledger/head are missing");
    const interrupted = readAuditLock(paths.auditLock, secret);
    if (interrupted.record.purpose !== "genesis" || auditLockOwnerState(interrupted.record) !== "dead") {
      fail("HGO-AUDIT", "audit genesis cannot be authenticated as an interrupted first append");
    }
  }
  let lock;
  try {
    lock = acquireAuditLock(paths, secret, { purpose: initialize ? "genesis" : "existing" });
    const prior = initialize ? null : requireValidAuditState(paths, secret).ledger;
    const entries = prior?.entries ?? [];
    const core = {
      schema: AUDIT_SCHEMA,
      sequence: entries.length + 1,
      previousMac: entries.at(-1)?.mac ?? "0".repeat(64),
      event,
    };
    const entry = { ...core, mac: createHmac("sha256", secret).update(canonical(core)).digest("hex") };
    // Preserve the old head's exact byte prefix so interruption after this
    // append remains recoverable even for authenticated noncanonical JSON.
    const ledgerBytes = Buffer.concat([
      prior?.ledgerBytes ?? Buffer.alloc(0),
      Buffer.from(`${JSON.stringify(entry)}\n`, "utf8"),
    ]);
    writeAtomic(paths.audit, ledgerBytes);
    writeAtomic(
      paths.auditHead,
      Buffer.from(`${JSON.stringify(auditHead(secret, [...entries, entry], ledgerBytes))}\n`, "utf8"),
    );
    return entry;
  } finally {
    releaseOwnedAuditLock(lock);
  }
}

// ---------------------------------------------------------------------------------
// R-AC-08 / R-AC-10: the command-offer journal for the external-operator hand-off.
//
// A second consumer of this module's existing fsync'd write discipline, never a
// second write discipline: `writeAtomic` above, the same owner-private directory
// `storage()` already returns, one JSON object per line.
//
// Deliberately NOT the HMAC-chained override ledger. That ledger records the
// override authority trail (denied/authorized/consumed) under a key whose custody
// is the thing being protected; this file records observational journal events for
// routes that never produce an override request at all. Chaining an observational
// record into an authority ledger would let a journal write failure corrupt the
// authority chain -- and would make the journal's own key custody a new problem.
//
// No lock file: unlike `appendAudit`, an entry here neither reads nor re-macs the
// prior entries, one guard hand-off is written per synchronous tool-call decision,
// and `writeAtomic`'s rename is atomic. The readback below then verifies OUR OWN
// line, so a concurrent writer can never be mistaken for a successful append.
// ---------------------------------------------------------------------------------
const COMMAND_OFFER_JOURNAL_ROTATE_BYTES = 262144;

export function appendCommandOfferJournal(event, { paths } = {}) {
  const path = paths.commandOffers;
  let prior = Buffer.alloc(0);
  if (existsSync(path)) {
    safePrivateFile(path);
    prior = readFileSync(path);
  }
  // Nothing reads this journal back beyond its own last line, so a full one is
  // moved aside, outside the authority namespace, and retained (PF-51).
  if (prior.length >= COMMAND_OFFER_JOURNAL_ROTATE_BYTES) {
    const archive = join(dirname(paths.base), "human-guard-override-journal-archive");
    mkdirSync(archive, { recursive: true, mode: 0o700 });
    renameSync(path, join(archive, `command-offers-${Date.now()}-${sha(prior).slice(0, 12)}.jsonl`));
    prior = Buffer.alloc(0);
  }
  const line = Buffer.from(`${JSON.stringify(event)}\n`, "utf8");
  writeAtomic(path, Buffer.concat([prior, line]));
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  let readback;
  try { readback = JSON.parse(lines.at(-1) ?? ""); }
  catch { fail("HGO-COMMAND-OFFER-JOURNAL", "command offer journal readback is malformed"); }
  if (canonical(readback) !== canonical(event)) {
    fail("HGO-COMMAND-OFFER-JOURNAL", "command offer journal readback does not match the appended event");
  }
  return { eventId: readback.eventId, candidateDigest: readback.candidateDigest, integrity: "verified" };
}

export function routeHandsCommandToHuman(route) {
  const action = route?.nextAction?.action;
  if (!object(action)) return false;
  return (typeof action.command === "string" && action.command.length > 0)
    || (typeof action.copyCommand === "string" && action.copyCommand.length > 0);
}

export const hgoAuthorityPortByCommon = new Map();

export const hgoLegacyAuthorityOperations = new WeakMap();
