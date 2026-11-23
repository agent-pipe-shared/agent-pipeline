// SPDX-License-Identifier: SUL-1.0
// Guard module "critic-generic-batch-support" (layer 0), split out of critic-generic-batch.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { randomBytes, createHash } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { ensureAgentPipelineRoot, repairOwnedWindowsPrivateDirectory } from "./hardened-private-directory.mjs";
import { sha256Canonical } from "./review-economy.mjs";
import { canonicalJson, sha256, readConsumedSessionAdmission } from "./critic-packet-preflight-read.mjs";
import { normalizePacketPath } from "./critic-packet-checkout.mjs";

export const GENERIC_CRITIC_BATCH_SCHEMA = "pipeline.critic-generic-batch.v1";

export const GENERIC_CRITIC_BATCH_V2_SCHEMA = "pipeline.critic-generic-batch.v2";

export const GENERIC_CRITIC_MEMBER_SCHEMA = "pipeline.critic-generic-batch-member.v1";

export const GENERIC_CRITIC_RESERVATION_SCHEMA = "pipeline.critic-generic-batch-reservation.v1";

export const SHA = /^[a-f0-9]{64}$/u;

export const ID = /^[a-f0-9]{32}$/u;

export const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;

export const DECLARATION = ["taskId", "baseCommit", "candidateCommit", "logicalWorkIds", "specPath", "guardrailPaths", "signedQualityImportAnchor"];

export const CORRECTION = [...DECLARATION, "changedBehaviorClaims", "pathInvariantMap", "coordinatorImpactConfirmed", "impactAmbiguous", "evidencePaths"];

// PO decision 2026-11-17 (AC-108): a correction request no longer supplies trustBoundaryChanged; a request that still carries it (an old one) is accepted and the value is ignored.
export const LEGACY_CORRECTION_KEY = "trustBoundaryChanged";

export const MEMBER = ["schema", "batchId", "registrationSha256", "kind", "logicalWorkIds", "target", "parent", "range", "delta", "recordSha256"];

export const REGISTRATION = ["schema", "batchId", "repositoryFingerprint", "declaredScope", "originTargets", "registrationSha256"];

const RESERVATION = ["schema", "batchId", "registrationSha256", "ordinal", "mode", "packetId", "packetDigest", "claimSha256", "preflightSha256", "memberSha256", "parent", "candidate", "range", "deltaEvidenceSha256", "sourceSha256", "decisionSha256"];

export const eq = (a, b) => canonicalJson(a) === canonicalJson(b);

export const packetDigest = value => sha256(canonicalJson(value));

export const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

export const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export class GenericCriticBatchError extends Error {
  constructor(code, detail, releaseActions = null) { super(detail ?? "Generic Critic batch is unavailable or refused."); this.name = "GenericCriticBatchError"; this.code = code; this.detail = detail ?? null; this.releaseActions = releaseActions; }
}

export function fail(code, detail, releaseActions = null) { throw new GenericCriticBatchError(code, detail, releaseActions); }

export function shape(v, keys) { if (!exact(v, keys)) fail("CGB-SHAPE"); }

export function ref(v) { shape(v, ["batchId", "registrationSha256"]); if (!ID.test(v.batchId) || !SHA.test(v.registrationSha256)) fail("CGB-SHAPE"); return v; }

export function paths(v, max = 128) {
  if (!Array.isArray(v) || v.length < 1 || v.length > max) fail("CGB-BOUND");
  const values = v.map(x => normalizePacketPath(x));
  if (new Set(values).size !== values.length) fail("CGB-SHAPE");
  return values.sort(compare);
}

export function logical(v) {
  const values = paths(v);
  if (values.some(x => x.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(x))) fail("CGB-SHAPE");
  return values;
}

function samePhysical(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.nlink === b.nlink
    && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

export function aclPlatform() { return genericCriticBatchIo.aclPlatform ?? process.platform; }

export function directory(p) {
  const s = lstatSync(p);
  if (!s.isDirectory()) fail("CGB-PHYSICAL", "CGB-PHYSICAL: directory check failed (not-directory).");
  if (s.isSymbolicLink()) fail("CGB-PHYSICAL", "CGB-PHYSICAL: directory check failed (symlink).");
  if (realpathSync(p) !== resolve(p)) fail("CGB-PHYSICAL", "CGB-PHYSICAL: directory check failed (realpath-mismatch).");
  if (aclPlatform() !== "win32") {
    if ((s.mode & 0o777) !== 0o700 || (process.getuid && s.uid !== process.getuid())) fail("CGB-PHYSICAL", "CGB-PHYSICAL: directory check failed (posix-mode-or-uid).");
  } else {
    const assessed = genericCriticBatchIo.assessWindowsPrivatePathFn(p);
    if (assessed?.status !== "secure") fail("CGB-PHYSICAL", `CGB-PHYSICAL: directory check failed (windows-acl=${assessed?.status ?? "unavailable"}${assessed?.reason ? `: ${assessed.reason}` : ""}).`);
  }
  return s;
}

export function stableJson(p) {
  directory(dirname(p));
  const before = lstatSync(p);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 8 * 1024 * 1024) {
    fail("CGB-PHYSICAL", "CGB-PHYSICAL: file check failed (not-bounded-regular-file).");
  }
  if (aclPlatform() !== "win32") {
    if ((before.mode & 0o777) !== 0o600 || (process.getuid && before.uid !== process.getuid())) fail("CGB-PHYSICAL", "CGB-PHYSICAL: file check failed (posix-mode-or-uid).");
  } else {
    const assessed = genericCriticBatchIo.assessWindowsPrivatePathFn(p);
    if (assessed?.status !== "secure") fail("CGB-PHYSICAL", `CGB-PHYSICAL: file check failed (windows-acl=${assessed?.status ?? "unavailable"}${assessed?.reason ? `: ${assessed.reason}` : ""}).`);
  }
  const fd = openSync(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!samePhysical(before, fstatSync(fd))) fail("CGB-PHYSICAL", "CGB-PHYSICAL: file check failed (stat-mismatch).");
    const bytes = readFileSync(fd);
    if (!samePhysical(before, fstatSync(fd)) || !samePhysical(before, lstatSync(p))) fail("CGB-STALE");
    const value = JSON.parse(bytes.toString("utf8"));
    if (!bytes.equals(Buffer.from(canonicalJson(value)))) fail("CGB-PHYSICAL", "CGB-PHYSICAL: file check failed (non-canonical-json).");
    return value;
  } catch (error) { if (error instanceof GenericCriticBatchError) throw error; fail("CGB-PHYSICAL", `CGB-PHYSICAL: file read failed (${typeof error?.code === "string" ? error.code : error?.name ?? "unknown"}).`); }
  finally { closeSync(fd); }
}

/** Test seam (mutable, restored by tests): the public functions take exact-shape inputs, so deps cannot ride on them. */
export const genericCriticBatchIo = {
  platform: process.platform,
  aclPlatform: null,
  fsyncFileFn: fsyncSync,
  fsyncDirFn: fsyncSync,
  assessWindowsPrivatePathFn: assessWindowsPrivatePath,
  hardenWindowsPrivateDirectoryFn: hardenWindowsPrivateDirectory,
  repairOwnedWindowsPrivateDirectoryFn: repairOwnedWindowsPrivateDirectory,
  ensureAgentPipelineRootFn: ensureAgentPipelineRoot,
};

export function physicalStep(step, error) {
  const cause = typeof error?.code === "string" ? error.code : typeof error?.name === "string" ? error.name : "unknown";
  const refusal = new GenericCriticBatchError("CGB-PHYSICAL", `CGB-PHYSICAL: ${step} failed (${cause}).`);
  refusal.cause = cause;
  refusal.step = step;
  throw refusal;
}

export function assertNamespace(c) {
  for (const binding of c.namespace) {
    const current = directory(binding.p);
    if (current.dev !== binding.dev || current.ino !== binding.ino) fail("CGB-PHYSICAL", "namespace identity drifted.");
  }
}

// Owner identity of a held transaction lock. mkdir stays the only exclusion primitive; the record
// exists so a later recovery can prove the owner is gone on this same host. It mirrors the audit-lock
// owner semantics of the human-guard override (those helpers are a guard test seam, so not imported).
export const LOCK_OWNER_FILE = "owner.json";

const LOCK_OWNER_SCHEMA = "pipeline.critic-generic-batch-lock-owner.v1";

const LOCK_OWNER_KEYS = ["schema", "platform", "hostId", "machineId", "bootId", "pidNamespace", "pid", "processStart", "nonce"];

const HEX64 = /^[0-9a-f]{64}$/u;

function digestText(text) { return createHash("sha256").update(text).digest("hex"); }

function readSmall(path) { try { return readFileSync(path, "utf8").trim(); } catch { return null; } }

export function procStartTicks(pid) {
  try { const text = readFileSync(`/proc/${pid}/stat`, "utf8"); return text.slice(text.lastIndexOf(")") + 2).trim().split(/\s+/u)[19] ?? null; }
  catch (error) { return error.code === "ENOENT" ? false : null; }
}

export function hostIdentity() {
  const linux = process.platform === "linux";
  let pidNamespace = null; if (linux) { try { pidNamespace = readlinkSync("/proc/self/ns/pid"); } catch {} }
  return {
    platform: process.platform,
    hostId: digestText(`host:${hostname()}`),
    machineId: digestText(`machine:${readSmall("/etc/machine-id") ?? "unavailable"}`),
    bootId: linux ? (readSmall("/proc/sys/kernel/random/boot_id")?.toLowerCase() ?? null) : null,
    pidNamespace,
  };
}

export function lockOwnerRecord() {
  const start = process.platform === "linux" ? procStartTicks(process.pid) : null;
  return { schema: LOCK_OWNER_SCHEMA, ...hostIdentity(), pid: process.pid, processStart: typeof start === "string" ? start : null, nonce: randomBytes(32).toString("hex") };
}

export function writeLockOwner(path, record) {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try { writeFileSync(fd, canonicalJson(record)); fsyncSync(fd); } finally { closeSync(fd); }
}

/** Bytes digest plus a validated record; record is null when missing, unreadable or malformed. */
export function readLockOwner(lock) {
  const path = join(lock, LOCK_OWNER_FILE);
  let st; try { st = lstatSync(path); } catch { return { sha: null, record: null }; }
  if (!st.isFile() || st.size > 4096) return { sha: "unreadable", record: null };
  let text; try { text = readFileSync(path, "utf8"); } catch { return { sha: "unreadable", record: null }; }
  const sha = digestText(text);
  let record; try { record = JSON.parse(text); } catch { return { sha, record: null }; }
  const ok = record !== null && typeof record === "object" && !Array.isArray(record)
    && eq(Object.keys(record).sort(compare), [...LOCK_OWNER_KEYS].sort(compare))
    && record.schema === LOCK_OWNER_SCHEMA && canonicalJson(record) === text
    && typeof record.platform === "string" && HEX64.test(String(record.hostId)) && HEX64.test(String(record.machineId))
    && (record.bootId === null || typeof record.bootId === "string") && (record.pidNamespace === null || typeof record.pidNamespace === "string")
    && Number.isSafeInteger(record.pid) && record.pid > 0 && (record.processStart === null || typeof record.processStart === "string")
    && HEX64.test(String(record.nonce));
  return { sha, record: ok ? record : null };
}

// The refusal of a held transaction lock names the sanctioned recovery verbs (D61), as the packet-held refusal names release.
export const HELD_LOCK_DETAIL = "The generic batch store transaction lock is held; if its owner process is gone, inspect it with the session-critic-finalizer inspect-batch-recovery verb (--root <repo>) and release an abandoned empty-store lock with the recover-batch verb (--root <repo> --request <file> carrying the inspected digestSha256).";

export function unlocked(c) { assertNamespace(c); if (existsSync(join(c.root, "transaction.lock"))) fail("CGB-HELD", HELD_LOCK_DETAIL); }

export function indexPath(c, kind, identity) { return join(c.root, kind, `${sha256Canonical(identity)}.json`); }

export function indexValue(batchRef, kind, identity) { return { schema: "pipeline.critic-generic-index.v1", kind, identity, batchRef }; }

export function boundIndex(c, kind, identity, batchRef) {
  const p = indexPath(c, kind, identity);
  if (!existsSync(p) || !eq(stableJson(p), indexValue(batchRef, kind, identity))) fail("CGB-MEMBER");
}

export function registration(c, batchRef) {
  ref(batchRef);
  const p = join(c.root, batchRef.batchId);
  directory(p); directory(join(p, "members"));
  const value = stableJson(join(p, "registration.json"));
  shape(value, REGISTRATION);
  const { registrationSha256, ...subject } = value;
  if (![GENERIC_CRITIC_BATCH_SCHEMA, GENERIC_CRITIC_BATCH_V2_SCHEMA].includes(value.schema) || !eq(batchRef, { batchId: value.batchId, registrationSha256 })
    || sha256Canonical(subject) !== registrationSha256 || value.repositoryFingerprint !== c.fingerprint
    || !exact(value.declaredScope, value.schema === GENERIC_CRITIC_BATCH_SCHEMA ? ["logicalWorkIds", "specification", "guardrails"] : ["logicalWorkIds", "specification", "guardrails", "reviewUnit"])
    || value.originTargets.length !== 1) fail("CGB-STALE");
  const complete = stableJson(join(p, "registration-complete.json"));
  if (!eq(complete, { schema: "pipeline.critic-generic-registration-complete.v1", batchRef })) fail("CGB-HELD");
  for (const identity of logical(value.declaredScope.logicalWorkIds)) boundIndex(c, "logical", identity, batchRef);
  for (const target of value.originTargets) boundIndex(c, "origins", target, batchRef);
  return { dir: p, value };
}

// D204: a full round after round 1 (the fallback of a delta request that moves a trust boundary) carries its number, so it never reuses the round-1 file.
export function reservationFile(mode, ordinal) { return (mode === "full" && ordinal === 1) || (mode === "delta" && ordinal === 2) ? `${mode}-admission.json` : `${mode}-${ordinal}-admission.json`; }

export function reservationAt(dir, mode, ordinal = mode === "full" ? 1 : 2) {
  const p = join(dir, reservationFile(mode, ordinal));
  if (!existsSync(p)) return null;
  const r = stableJson(p); shape(r, RESERVATION);
  if (r.schema !== GENERIC_CRITIC_RESERVATION_SCHEMA || r.mode !== mode || r.ordinal !== ordinal
    || !ID.test(r.packetId) || !SHA.test(r.packetDigest) || !SHA.test(r.claimSha256) || !SHA.test(r.preflightSha256)
    || !SHA.test(r.sourceSha256) || !SHA.test(r.decisionSha256)) fail("CGB-RESERVATION");
  return r;
}

// D190: the PO decision removed the round cap for diff rounds; this bound only protects against a corrupt directory.
export const MAX_BATCH_DELTA_ORDINAL = 4096;

export function reservations(dir) {
  // Round 2 is stored as delta-admission.json (reservationFile); later rounds carry their number.
  const ordinals = readdirSync(dir).map(name => (name === "delta-admission.json" ? ["", "2"] : /^(?:delta|full)-([0-9]+)-admission\.json$/u.exec(name))).filter(Boolean).map(match => Number(match[1]));
  if (ordinals.some(ordinal => ordinal > MAX_BATCH_DELTA_ORDINAL)) fail("CGB-BUDGET", `A reservation file of this batch carries a round number above ${MAX_BATCH_DELTA_ORDINAL}; the batch directory is corrupt. Nothing is deleted.`);
  const full = reservationAt(dir, "full");
  const rows = full ? [full] : [];
  for (let ordinal = 2; ordinal <= Math.max(1, ...ordinals); ordinal++) {
    const asDelta = reservationAt(dir, "delta", ordinal), asFull = reservationAt(dir, "full", ordinal);
    if (asDelta && asFull) fail("CGB-HELD");
    const r = asDelta ?? asFull;
    if (r) { if (rows.length !== ordinal - 1) fail("CGB-HELD"); rows.push(r); }
  }
  return rows;
}

export function invoke(action) {
  try { return action(); }
  catch (error) {
    if (error instanceof GenericCriticBatchError) throw error;
    // The returned code stays CGB-PHYSICAL for compatibility; `cause` and the bounded detail name the
    // original failure so a foreign error (fs errno, git, JSON) is never mistaken for an opaque layout refusal.
    const cause = typeof error?.code === "string" ? error.code : typeof error?.name === "string" ? error.name : "unknown";
    const msg = typeof error?.message === "string" ? error.message.split(/\r?\n/u)[0].trim().slice(0, 160) : "";
    const refusal = new GenericCriticBatchError("CGB-PHYSICAL", `foreign error (${cause}${msg ? `: ${msg}` : ""})`);
    refusal.cause = cause;
    throw refusal;
  }
}

// CGR-02: a stale round must be replaceable without first running it to its end. For every packet the old batch still holds unconsumed (and that release accepts:
// prepared or claimed) the refusal hands over the release as a ready, exact action: the request file, its body, the command, and what it costs.
const RELEASE_COST = "Cost: that packet reviewed nothing the course keeps; its reservation is freed and the packet is parked, nothing is deleted.";

export function releaseActionsOf(c, packetIds) {
  const actions = [];
  for (const packetId of packetIds) {
    let phase = null;
    try { phase = JSON.parse(readFileSync(join(c.controlRoot, packetId, "state.json"), "utf8"))?.phase ?? null; } catch { phase = null; }
    if (phase !== "prepared" && phase !== "claimed") continue;
    const requestFile = `scratch/release-${packetId.slice(0, 8)}.json`;
    actions.push(Object.freeze({ packetId, phase, requestFile,
      request: Object.freeze({ schema: "pipeline.session-critic-release-request.v1", packetId, reason: "replaced by a newer candidate of the same course" }),
      command: `node \${PIPELINE_PLUGIN_ROOT}/scripts/session-critic-finalizer.mjs release --root <root> --request ${requestFile}`, cost: RELEASE_COST }));
  }
  return actions;
}

export function packetConsumed(c, packetId) {
  try { readConsumedSessionAdmission({ controlRoot: c.controlRoot, packetId }); return true; } catch { return false; }
}
