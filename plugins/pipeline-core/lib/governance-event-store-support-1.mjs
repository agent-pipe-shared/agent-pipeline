// SPDX-License-Identifier: SUL-1.0
// Guard module "governance-event-store-support-1" (layer 0), split out of governance-event-store.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { mkdir, open, readFile, realpath, readdir, rename, unlink, lstat, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { canonicalSha256, canonicalizeJson, parseStrictJson, validateGovernanceEventEnvelope } from "./governance-event.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { validateHumanGovernanceDecision } from "./human-governance-decision.mjs";
import { isHumanRoleExceptionDecision, validateHumanRoleExceptionDecision } from "./human-role-exception-decision.mjs";
import { validateLifecycleGovernanceEvent } from "./lifecycle-governance-events.mjs";
import { GOVERNANCE_ACTION_EVENT_SCHEMA, validateGovernanceActionEvent } from "./governance-action-events.mjs";
import { EVENT_CLASSES, representedEventClasses, validateAgentDecisionEvent } from "./agent-decision-journal.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { ensureAgentPipelineRoot, ensureHardenedPrivateDirectory } from "./hardened-private-directory.mjs";
import { relativeUnderRoot } from "./path-spelling.mjs";

const REGISTRY_SCHEMA = "pipeline.governance-stream-registry.v1";

export const HEADS_SCHEMA = "pipeline.governance-event-heads.v1";

export const SHA256 = /^[a-f0-9]{64}$/u;

const EVENT_FILE = /^([1-9][0-9]*)-([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\.json$/u;

const TEMPORARY_EVENT_FILE = /^\.([1-9][0-9]*-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\.json)\.[a-f0-9]{24}\.tmp$/u;

const STREAM_LOCK_GUARD_FILE = ".lock.guard";

export const STREAM_LOCK_SCHEMA = "pipeline.governance-event-stream-lock.v1";

const INTENT_OMITTED_FIELDS = new Set(["sequence", "previousEventDigest", "payloadDigest", "eventDigest"]);

export const STREAMS = new Map([
  ["human", { origin: "human", authorityClass: "human-authority" }],
  ["agent", { origin: "agent", authorityClass: "non-authoritative" }],
  ["lifecycle", { origin: "lifecycle", authorityClass: "non-authoritative" }],
]);

const RESTRICTED_RECORD_SCHEMA = "pipeline.restricted-governance-record.v1";

const RESTRICTED_AUTHORITY = "restricted-store-operator";

const LEGACY_ACTION_KINDS = new Set(["verification", "review", "gate", "recovery", "reconciliation"]);

export class GovernanceEventStoreError extends Error {
  constructor(code, message = "Governance event store operation failed.") {
    super(message);
    this.name = "GovernanceEventStoreError";
    this.code = code;
  }
}

export function fail(code, message) { throw new GovernanceEventStoreError(code, message); }

export function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

export function exactKeys(value, keys) { return isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }

export function repositoryPath(root, relative) {
  if (typeof relative !== "string" || relative.length === 0 || path.isAbsolute(relative)) fail("GES-PATH", "A repository-relative path is required.");
  const normalized = path.posix.normalize(relative.replaceAll("\\", "/"));
  if (normalized === "." || normalized === ".." || normalized.startsWith("../")) fail("GES-PATH", "The path escapes the repository.");
  const resolved = path.resolve(root, normalized);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) fail("GES-PATH", "The path escapes the repository.");
  return resolved;
}

export async function lstatOrNull(target) {
  try { return await lstat(target); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
}

export async function assertNoSymlink(target, { required = true, directory } = {}) {
  const entry = await lstatOrNull(target);
  if (!entry) {
    if (required) fail("GES-MISSING", "A required governance path is missing.");
    return null;
  }
  if (entry.isSymbolicLink()) fail("GES-SYMLINK", "Symbolic links are forbidden in governance storage.");
  if (directory === true && !entry.isDirectory()) fail("GES-NOT-DIRECTORY", "A governance directory was replaced by a non-directory.");
  if (directory === false && !entry.isFile()) fail("GES-NOT-FILE", "A governance file was replaced by a non-file.");
  return entry;
}

export const LOCAL_REPOSITORY_BINDING_SCHEMA = "pipeline.governance-event-repository-binding.v2";

const LOCAL_REPOSITORY_BINDING_SCHEMA_V1 = "pipeline.governance-event-repository-binding.v1";

export const LOCAL_REPOSITORY_BINDING_SEGMENTS = ["agent-pipeline", "governance-events", "repository-binding.json"];

/**
 * NVA-REPOID-1: the identity itself is no longer a function of any absolute
 * path (AK14-direction.md). `derivePoGateRepositoryFingerprint` -- a hash of
 * `gitCommonDir + primaryRoot` -- answered "which path am I at", which is
 * exactly the quantity that differs when the identical checkout is reached
 * via `/mnt/c/...` (WSL) versus `C:\...` (native Windows): same bytes, two
 * path namespaces a single process can never unify with `realpath`. The
 * question this identity actually needs to answer is "am I the same
 * checkout this state was bound to" -- answered by a value generated once,
 * on first use, and persisted as local, untracked bytes under the git
 * common directory (`repository-binding.json`, parallel to
 * `po-gate-authority.mjs`'s profile-receipt pattern). Those bytes are
 * addressed differently by each path namespace but are the same bytes, so
 * every access path that resolves to this checkout's `.git` reads back the
 * same identity. A genuinely different physical repository has its own
 * binding file (or none yet) and therefore a different identity.
 */
async function discoverLegacyRepositoryFingerprints(root) {
  const aliases = new Set();
  for (const streamId of STREAMS.keys()) {
    const streamRoot = path.join(root, "governance", "events", streamId);
    const entry = await lstatOrNull(streamRoot);
    if (!entry || entry.isSymbolicLink() || !entry.isDirectory()) continue;
    let entries;
    try { entries = await readdir(streamRoot, { withFileTypes: true }); } catch { continue; }
    for (const dirEntry of entries) {
      if (!dirEntry.isFile() || dirEntry.isSymbolicLink() || !EVENT_FILE.test(dirEntry.name)) continue;
      let value;
      try { value = parseStrictJson(await readFile(path.join(streamRoot, dirEntry.name))); } catch { continue; }
      // Deliberately lenient: this is a one-time discovery pass over whatever
      // is currently checked out, not authoritative validation -- every real
      // read still goes through readEvent/readCandidateStreamEvent's full
      // checks. A file that fails to parse or lacks a SHA256-shaped
      // `repositoryFingerprint` simply contributes no alias; it is neither
      // trusted nor rejected here.
      if (isRecord(value) && typeof value.repositoryFingerprint === "string" && SHA256.test(value.repositoryFingerprint)) aliases.add(value.repositoryFingerprint);
    }
  }
  return [...aliases].sort();
}

/**
 * Bind-on-first-use: a checkout with no binding file yet (every fresh clone)
 * mints a fresh random identity and, in the same write, adopts whatever
 * `repositoryFingerprint` values are actually present in this checkout's own
 * already-committed events as legacy aliases -- exactly once, never
 * re-derived on a later call (GESBIND-legacy-finding.md). A previously
 * bound v1 file (written before legacy-alias support existed, by
 * NVA-GESBIND-1/dd50d386) is migrated in place: its already-bound identity
 * is kept fixed (an existing checkout's identity must never change under
 * it) and aliases are adopted now, once, exactly as a fresh bind would.
 * Once a v2 binding exists, it is read-only authority: there is no longer a
 * freshly-recomputable physical value to re-verify it against, and a v2
 * binding is never rewritten again.
 */
async function bindLocalRepositoryFingerprint(gitCommonDir, root) {
  const directory = path.join(gitCommonDir, ...LOCAL_REPOSITORY_BINDING_SEGMENTS.slice(0, -1));
  const target = path.join(gitCommonDir, ...LOCAL_REPOSITORY_BINDING_SEGMENTS);
  await assertNoSymlinkAncestry(target);
  const existing = await lstatOrNull(target);
  if (!existing) {
    const legacyAliases = await discoverLegacyRepositoryFingerprints(root);
    const generated = randomBytes(32).toString("hex");
    // This is the first creator of `<common>/agent-pipeline` on a fresh repository (Ruling 141): the
    // root goes through the one hardened entry point, and the `governance-events` child is created
    // owner-private beneath it. A recursive mkdir at 0o755 left the root world-readable on POSIX and
    // with inherited ACEs on win32.
    const { path: privateRoot } = ensureAgentPipelineRoot(gitCommonDir);
    ensureHardenedPrivateDirectory(privateRoot, directory);
    await assertNoSymlink(directory, { directory: true });
    await writeAtomic(target, `${canonicalizeJson({ schema: LOCAL_REPOSITORY_BINDING_SCHEMA, repositoryFingerprint: generated, legacyAliases, boundAtEpochMs: Date.now() })}\n`);
    return { fingerprint: generated, legacyAliases };
  }
  await assertNoSymlink(target, { directory: false });
  let binding;
  try { binding = parseStrictJson(await readFile(target)); } catch { fail("GES-REPOSITORY-BINDING", "The local repository binding is not strict JSON."); }
  if (isRecord(binding) && binding.schema === LOCAL_REPOSITORY_BINDING_SCHEMA_V1
    && exactKeys(binding, ["schema", "repositoryFingerprint", "boundAtEpochMs"])
    && SHA256.test(binding.repositoryFingerprint) && Number.isInteger(binding.boundAtEpochMs) && binding.boundAtEpochMs >= 0) {
    const legacyAliases = await discoverLegacyRepositoryFingerprints(root);
    const migrated = { schema: LOCAL_REPOSITORY_BINDING_SCHEMA, repositoryFingerprint: binding.repositoryFingerprint, legacyAliases, boundAtEpochMs: binding.boundAtEpochMs };
    await writeAtomic(target, `${canonicalizeJson(migrated)}\n`);
    return { fingerprint: migrated.repositoryFingerprint, legacyAliases };
  }
  if (!exactKeys(binding, ["schema", "repositoryFingerprint", "legacyAliases", "boundAtEpochMs"]) || binding.schema !== LOCAL_REPOSITORY_BINDING_SCHEMA
    || !SHA256.test(binding.repositoryFingerprint) || !Array.isArray(binding.legacyAliases)
    || binding.legacyAliases.length !== new Set(binding.legacyAliases).size
    || binding.legacyAliases.some((value) => typeof value !== "string" || !SHA256.test(value) || value === binding.repositoryFingerprint)
    || !Number.isInteger(binding.boundAtEpochMs) || binding.boundAtEpochMs < 0) fail("GES-REPOSITORY-BINDING", "The local repository binding is invalid.");
  return { fingerprint: binding.repositoryFingerprint, legacyAliases: binding.legacyAliases };
}

export async function assertPhysicalRoot(repositoryRoot) {
  if (typeof repositoryRoot !== "string" || !path.isAbsolute(repositoryRoot)) fail("GES-ROOT", "repositoryRoot must be an absolute path.");
  const root = await realpath(repositoryRoot);
  await assertNoSymlink(root, { directory: true });
  let repository;
  try { repository = discoverRepository(root); } catch { fail("GES-REPOSITORY", "repositoryRoot is not a physical Git repository."); }
  const { fingerprint, legacyAliases } = await bindLocalRepositoryFingerprint(repository.commonDir, root);
  return { root, fingerprint, acceptedFingerprints: new Set([fingerprint, ...legacyAliases]) };
}

/**
 * Is `target` the root `root` or below it? Both are judged in their native form: win32 folds case and accepts either
 * separator (`path.win32.relative` does both), and a spelling on another drive is outside. `relativeUnderRoot` adds the
 * darwin measured case-insensitive volume rule. Pure: no file system access (C76 CI-G8; `platform` is a test seam).
 */
export function isPathInsideRoot(root, target, platform = process.platform) {
  const api = platform === "win32" ? path.win32 : path.posix;
  const relation = api.relative(root, target);
  if (relation === "" || (relation !== ".." && !relation.startsWith(`..${api.sep}`) && !api.isAbsolute(relation))) return true;
  return relativeUnderRoot(target, root, { platform }) !== null;
}

/**
 * The physical (`realpath`, which resolves symbolic links, 8.3 short names and the stored case) form of the nearest
 * existing ancestor of `target`, followed by the segments that do not exist yet. A dangling link stops at its parent, which
 * is harmless here: `assertRestrictedRoot` refuses every symbolic link in the path before it creates anything.
 */
async function canonicalFuturePath(target) {
  const missing = [];
  let current = target;
  for (;;) {
    try {
      return path.join(await realpath(current), ...missing);
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

async function assertAbsoluteOutsideRepository(repositoryRoot, storeRoot) {
  if (typeof storeRoot !== "string" || !path.isAbsolute(storeRoot)) fail("GES-RESTRICTED-ROOT", "Restricted storage must use an absolute machine-local path.");
  const target = path.resolve(storeRoot);
  // Canonical forms on both sides: a case-different or 8.3 spelling on win32, or a link into the repository, names the repository too.
  // The typed (lexical) spelling is judged too, so the refusal is never narrower than it was.
  if (isPathInsideRoot(path.resolve(repositoryRoot), target) || isPathInsideRoot(await canonicalFuturePath(repositoryRoot), await canonicalFuturePath(target))) fail("GES-RESTRICTED-IN-REPOSITORY", "Restricted storage must be outside the repository and Git history.");
  return target;
}

export async function assertNoSymlinkAncestry(target) {
  const parsed = path.parse(target);
  const pieces = target.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (const piece of pieces) {
    current = path.join(current, piece);
    const entry = await lstatOrNull(current);
    if (entry?.isSymbolicLink()) fail("GES-SYMLINK", "Symbolic links are forbidden in governance storage.");
  }
}

/**
 * `create`/`create=false` selects harden-vs-assess exactly the way
 * `private-boundary.mjs`'s `ensurePrivateDirectory` tracks `created` per
 * directory: a freshly-created restricted root is hardened (we made it, so
 * we may fix its DACL); a pre-existing one is only assessed, never
 * hardened, so a raced-in or attacker-controlled directory is never
 * silently claimed as ours. `io` is an injectable dependency seam (default
 * real `process.platform`/`hardenWindowsPrivateDirectory`/
 * `assessWindowsPrivatePath`), mirroring `afk-ledger.mjs`'s `resolveIo`
 * pattern, so this win32-only branch is unit-testable on any host.
 */
export async function assertRestrictedRoot(repositoryRoot, storeRoot, { create = false } = {}, io = {}) {
  const target = await assertAbsoluteOutsideRepository(repositoryRoot, storeRoot);
  // Refuse first, create after: a symbolic link anywhere in the path is refused BEFORE `mkdir` could create the directory
  // through it (a link into the repository used to leave a directory inside the repository before the refusal).
  await assertNoSymlinkAncestry(target);
  let created = false;
  if (create) {
    const made = await mkdir(target, { recursive: true, mode: 0o700 });
    created = typeof made === "string";
  }
  await assertNoSymlinkAncestry(target);
  await assertNoSymlink(target, { directory: true });
  const metadata = await stat(target);
  const platform = io.platform ?? process.platform;
  const posixModeViolation = platform !== "win32" && (metadata.mode & 0o077) !== 0;
  if (posixModeViolation) fail("GES-RESTRICTED-PERMISSIONS", "Restricted storage must not grant group or other access.");
  if (platform !== "win32" && typeof process.getuid === "function" && metadata.uid !== process.getuid()) fail("GES-RESTRICTED-OWNER", "Restricted storage is not owned by this operator.");
  if (platform === "win32") {
    const harden = io.harden ?? hardenWindowsPrivateDirectory;
    const assess = io.assess ?? assessWindowsPrivatePath;
    // Only harden unconditionally when this call created the root. For an existing root under create:true,
    // assess first and skip re-hardening when already secure (saving two PowerShell spawns per write on win32),
    // repairing via harden only when the existing root is insecure (PO Option A).
    let state;
    if (create && created) {
      state = harden(target);
    } else if (create) {
      state = assess(target);
      if (state.status !== "secure") state = harden(target);
    } else {
      state = assess(target);
    }
    if (state.status !== "secure") fail("GES-RESTRICTED-WINDOWS-ASSURANCE", `Restricted storage Windows DACL assurance is ${state.status}${state.reason ? `: ${state.reason}` : ""}.`);
  }
  return target;
}

export function assertEncryptionKey(key) {
  if (!(key instanceof Uint8Array) || key.byteLength !== 32) fail("GES-RESTRICTED-KEY", "Restricted storage requires a 32-byte externally protected encryption key.");
  return Buffer.from(key);
}

export function createRestrictedAuthorization({ key, repositoryFingerprint, operation, recordId = null, expectedRecordDigest = null } = {}) {
  const encryptionKey = assertEncryptionKey(key);
  if (!new Set(["put", "query", "erase", "destroy-key"]).has(operation) || (recordId !== null && !/^[a-f0-9]{32}$/u.test(recordId)) || (expectedRecordDigest !== null && !SHA256.test(expectedRecordDigest))) fail("GES-RESTRICTED-AUTHORIZATION", "Restricted authorization binding is invalid.");
  const binding = { authorityClass: RESTRICTED_AUTHORITY, repositoryFingerprint, operation, recordId, expectedRecordDigest };
  return Object.freeze({ ...binding, proof: createHmac("sha256", encryptionKey).update(canonicalizeJson(binding), "utf8").digest("hex") });
}

export function assertRestrictedAuthorization(authorization, key, repositoryFingerprint, operation, recordId = null, expectedRecordDigest = null) {
  if (!exactKeys(authorization, ["authorityClass", "repositoryFingerprint", "operation", "recordId", "expectedRecordDigest", "proof"]) || authorization.authorityClass !== RESTRICTED_AUTHORITY
    || authorization.repositoryFingerprint !== repositoryFingerprint || authorization.operation !== operation || authorization.recordId !== recordId || authorization.expectedRecordDigest !== expectedRecordDigest || !SHA256.test(authorization.proof)) fail("GES-RESTRICTED-AUTHORIZATION", "Restricted authorization binding is invalid.");
  const expected = createRestrictedAuthorization({ key, repositoryFingerprint, operation, recordId, expectedRecordDigest }).proof;
  if (!timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(authorization.proof, "hex"))) fail("GES-RESTRICTED-AUTHORIZATION", "Restricted authorization proof is invalid.");
}

export function restrictedRecordPath(storeRoot, recordId) {
  if (typeof recordId !== "string" || !/^[a-f0-9]{32}$/u.test(recordId)) fail("GES-RESTRICTED-ID", "A restricted record identifier is invalid.");
  return path.join(storeRoot, "records", `${recordId}.json`);
}

/**
 * Judge one directory below the restricted store root (`records`, `receipts`,
 * `key-destruction-journal`).  POSIX: the owner-only mode check, unchanged.  On
 * win32 `stat().mode` is not DACL data (a directory reports 0o777), so the same
 * refusal is decided by the module family's DACL assessment instead, with the
 * create -> harden, existing -> assess split `assertRestrictedRoot` applies to
 * the store root: `created` is true only when THIS call made the directory (the
 * `mkdir({ recursive })` return value), so a pre-existing or raced-in directory
 * is only assessed, never silently claimed.  The refusal keeps its typed code.
 */
async function assertRestrictedChildPrivate(target, { created, label }) {
  if (process.platform === "win32") {
    const state = created ? hardenWindowsPrivateDirectory(target) : assessWindowsPrivatePath(target);
    if (state.status !== "secure") fail("GES-RESTRICTED-PERMISSIONS", `${label} must not grant group or other access (Windows DACL assurance is ${state.status}${state.reason ? `: ${state.reason}` : ""}).`);
    return;
  }
  const metadata = await stat(target);
  if ((metadata.mode & 0o077) !== 0) fail("GES-RESTRICTED-PERMISSIONS", `${label} must not grant group or other access.`);
}

export async function restrictedRecordsRoot(storeRoot, { create = true } = {}) {
  const recordsRoot = path.join(storeRoot, "records");
  const created = create && (await mkdir(recordsRoot, { recursive: true, mode: 0o700 })) !== undefined;
  await assertNoSymlink(recordsRoot, { directory: true });
  await assertRestrictedChildPrivate(recordsRoot, { created, label: "Restricted records" });
  return recordsRoot;
}

export async function restrictedAuxiliaryRoot(storeRoot, name) {
  const target = path.join(storeRoot, name);
  const created = (await mkdir(target, { recursive: true, mode: 0o700 })) !== undefined;
  await assertNoSymlink(target, { directory: true });
  await assertRestrictedChildPrivate(target, { created, label: "Restricted auxiliary storage" });
  return target;
}

export function assertRestrictedIdempotencyKey(idempotencyKey) {
  if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(idempotencyKey)) fail("GES-RESTRICTED-IDEMPOTENCY", "Restricted mutations require a closed idempotency key.");
  return idempotencyKey;
}

export function rawSha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export async function readRestrictedRecord(storeRoot, recordId) {
  const target = restrictedRecordPath(storeRoot, recordId);
  await assertNoSymlink(target, { directory: false });
  let record;
  try { record = parseStrictJson(await readFile(target)); } catch { fail("GES-RESTRICTED-RECORD", "The restricted record is not strict JSON."); }
  return { target, record, digest: canonicalSha256(record) };
}

export async function restrictedStatus(storeRoot) {
  const expectedRecordsRoot = path.join(storeRoot, "records");
  if (!await lstatOrNull(expectedRecordsRoot)) return { encryptedRecordCount: 0, expiredRecordCount: 0, keyGenerations: Object.freeze([]) };
  const recordsRoot = await restrictedRecordsRoot(storeRoot, { create: false });
  const entries = await readdir(recordsRoot, { withFileTypes: true });
  const keyGenerations = new Map();
  let expiredRecordCount = 0;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) fail("GES-SYMLINK", "Symbolic links are forbidden in governance storage.");
    if (!entry.isFile() || !/^[a-f0-9]{32}\.json$/u.test(entry.name)) fail("GES-RESTRICTED-PATH", "Restricted storage contains an unsafe path.");
    const { record } = await readRestrictedRecord(storeRoot, entry.name.slice(0, -5));
    if (!exactKeys(record, ["schema", "algorithm", "keyGeneration", "expiresAtEpochMs", "nonce", "ciphertext", "tag"]) || record.schema !== RESTRICTED_RECORD_SCHEMA || record.algorithm !== "aes-256-gcm" || typeof record.keyGeneration !== "string" || !Number.isSafeInteger(record.expiresAtEpochMs)) fail("GES-RESTRICTED-RECORD", "The restricted record shape is invalid.");
    keyGenerations.set(record.keyGeneration, (keyGenerations.get(record.keyGeneration) ?? 0) + 1);
    if (record.expiresAtEpochMs <= Date.now()) expiredRecordCount += 1;
  }
  return { encryptedRecordCount: entries.length, expiredRecordCount, keyGenerations: Object.freeze([...keyGenerations.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([keyGeneration, recordCount]) => Object.freeze({ keyGeneration, recordCount }))) };
}

export async function findRestrictedIdempotency(restrictedRoot, key, idempotencyKey) {
  const recordsRoot = await restrictedRecordsRoot(restrictedRoot);
  const entries = await readdir(recordsRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) fail("GES-SYMLINK", "Symbolic links are forbidden in governance storage.");
    if (!entry.isFile() || !/^[a-f0-9]{32}\.json$/u.test(entry.name)) fail("GES-RESTRICTED-PATH", "Restricted storage contains an unsafe path.");
    const recordId = entry.name.slice(0, -5);
    const record = parseStrictJson(await readFile(restrictedRecordPath(restrictedRoot, recordId)));
    let event;
    try { event = decryptRestrictedRecord(record, key); } catch (error) {
      if (error?.code === "GES-RESTRICTED-EXPIRED") continue;
      throw error;
    }
    if (event.idempotencyKey === idempotencyKey) return { recordId, record, event };
  }
  return null;
}

export function encryptRestrictedRecord(event, key, keyGeneration, expiresAtEpochMs) {
  if (typeof keyGeneration !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(keyGeneration)) fail("GES-RESTRICTED-KEY-GENERATION", "A non-secret key generation identifier is required.");
  if (!Number.isSafeInteger(expiresAtEpochMs) || expiresAtEpochMs <= Date.now()) fail("GES-RESTRICTED-EXPIRY", "Restricted records require a future integer expiry.");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(canonicalizeJson(event), "utf8"), cipher.final()]);
  return {
    schema: RESTRICTED_RECORD_SCHEMA,
    algorithm: "aes-256-gcm",
    keyGeneration,
    expiresAtEpochMs,
    nonce: nonce.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };
}

export function decryptRestrictedRecord(record, key) {
  if (!exactKeys(record, ["schema", "algorithm", "keyGeneration", "expiresAtEpochMs", "nonce", "ciphertext", "tag"])
    || record.schema !== RESTRICTED_RECORD_SCHEMA || record.algorithm !== "aes-256-gcm" || !Number.isSafeInteger(record.expiresAtEpochMs)) fail("GES-RESTRICTED-RECORD", "The restricted record shape is invalid.");
  if (record.expiresAtEpochMs <= Date.now()) fail("GES-RESTRICTED-EXPIRED", "The restricted record has expired.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(record.nonce, "base64url"));
    decipher.setAuthTag(Buffer.from(record.tag, "base64url"));
    return parseStrictJson(Buffer.concat([decipher.update(Buffer.from(record.ciphertext, "base64url")), decipher.final()]));
  } catch (error) {
    if (error instanceof GovernanceEventStoreError) throw error;
    fail("GES-RESTRICTED-DECRYPT", "Restricted record decryption or authentication failed.");
  }
}

export async function ensureSafeDirectory(root, relative) {
  const pieces = relative.split("/");
  let current = root;
  for (const piece of pieces) {
    current = repositoryPath(root, path.posix.join(path.relative(root, current).replaceAll(path.sep, "/"), piece));
    const existing = await lstatOrNull(current);
    if (!existing) await mkdir(current, { mode: 0o755 });
    await assertNoSymlink(current, { directory: true });
  }
  return current;
}

function validateRegistry(registry) {
  const keys = ["schema", "repositoryFingerprint", "canonicalization", "digestAlgorithm", "eventDigestDomain", "storageRoot", "streams"];
  if (!exactKeys(registry, keys) || registry.schema !== REGISTRY_SCHEMA || !SHA256.test(registry.repositoryFingerprint)
    || registry.canonicalization !== "RFC8785" || registry.digestAlgorithm !== "sha-256"
    || registry.eventDigestDomain !== "pipeline.governance-event.v1\0" || registry.storageRoot !== "governance/events"
    || !Array.isArray(registry.streams) || registry.streams.length !== 3) fail("GES-REGISTRY", "The stream registry is invalid.");
  const seen = new Set();
  for (const stream of registry.streams) {
    const expected = STREAMS.get(stream?.streamId);
    if (!expected || seen.has(stream.streamId) || !exactKeys(stream, ["streamId", "origin", "authorityClass", "relativeRoot", "storageProfile", "genesis"])
      || stream.origin !== expected.origin || stream.authorityClass !== expected.authorityClass || stream.relativeRoot !== stream.streamId
      || stream.storageProfile !== "repository-public-safe" || !exactKeys(stream.genesis, ["sequence", "eventDigest"])
      || stream.genesis.sequence !== 0 || stream.genesis.eventDigest !== null) fail("GES-REGISTRY", "The stream registry is invalid.");
    seen.add(stream.streamId);
  }
  return registry;
}

export async function loadRegistry(root, registryPath = "governance/events/registry.json") {
  const target = repositoryPath(root, registryPath);
  await assertNoSymlinkAncestry(target);
  await assertNoSymlink(target, { directory: false });
  let parsed;
  try { parsed = parseStrictJson(await readFile(target)); } catch (error) {
    if (error instanceof GovernanceEventStoreError) throw error;
    fail("GES-REGISTRY", "The stream registry is not strict JSON.");
  }
  return { registry: validateRegistry(parsed), path: target };
}

export async function loadCapturePolicy(root) {
  const target = repositoryPath(root, "governance/events/capture-policy.json");
  await assertNoSymlinkAncestry(target); await assertNoSymlink(target, { directory: false });
  let policy;
  try { policy = parseStrictJson(await readFile(target)); } catch { fail("GES-CAPTURE-POLICY", "Capture policy is not strict JSON."); }
  // A-AC-07: additive to the pre-existing per-origin `materiality` concept on
  // `streams` (unchanged below) -- `mandatoryEventClasses` is a second, named
  // axis: which of the seven closed `EVENT_CLASSES` may never be silently
  // sampled/discarded, independent of which origin stream carried them.
  if (!exactKeys(policy, ["schema", "policyId", "revision", "defaultAction", "streams", "sanitizedReceipt", "mandatoryEventClasses"])
    || policy.schema !== "pipeline.governance-capture-policy.v1" || policy.defaultAction !== "deny" || !Array.isArray(policy.streams) || policy.streams.length !== 3
    || !Array.isArray(policy.mandatoryEventClasses) || new Set(policy.mandatoryEventClasses).size !== policy.mandatoryEventClasses.length
    || !policy.mandatoryEventClasses.every((entry) => EVENT_CLASSES.has(entry))) fail("GES-CAPTURE-POLICY", "Capture policy is invalid.");
  return policy;
}

/**
 * A-AC-07: the enforcement half of `mandatoryEventClasses`. A `captured`
 * decision is always admitted unchanged (today's only behavior, preserved).
 * A `sampled-out` decision -- an explicit caller choice not to durably
 * persist this event -- is admitted only for the `agent` origin (the sole
 * stream whose pre-existing `materiality` is `policy-selected` rather than
 * `required`; every other origin's events were never discardable and stay
 * that way), and only when none of the event's `representedEventClasses`
 * intersect the active policy's `mandatoryEventClasses`. A mandatory class
 * fails closed with a coded error rather than silently proceeding to drop
 * the event.
 */
export function assertMandatoryCaptureNotSkipped(event, policy, captureDecision) {
  if (captureDecision !== "captured" && captureDecision !== "sampled-out") fail("GES-CAPTURE-DECISION", "An explicit captured or sampled-out capture decision is required.");
  if (captureDecision === "captured") return;
  if (event.origin !== "agent") fail("GES-MANDATORY-CAPTURE", "Only the policy-selected agent stream may ever be sampled out; this origin's events are never discardable.");
  let journal;
  try { journal = validateAgentDecisionEvent(event.payload); } catch { fail("GES-PAYLOAD-SCHEMA", "Agent decision payload is not closed or valid."); }
  const classes = representedEventClasses(journal);
  const hit = policy.mandatoryEventClasses.find((entry) => classes.has(entry));
  if (hit !== undefined) fail("GES-MANDATORY-CAPTURE", `Capture policy marks the ${hit} event class mandatory; it cannot be silently sampled out or discarded.`);
}

function assertGovernanceActionPayloadBinding(event) {
  let action;
  try { action = validateGovernanceActionEvent(event.payload); }
  catch { fail("GES-PAYLOAD-SCHEMA", "Governance action payload is not closed, valid, or digest-bound."); }
  const notApplicable = (value) => exactKeys(value, ["state"]) && value.state === "not-applicable";
  const same = (left, right) => canonicalizeJson(left) === canonicalizeJson(right);
  if (event.eventId !== action.eventId
    || event.idempotencyKey !== action.correlation.actionId
    || event.eventType !== `lifecycle.action.${action.kind}`
    || !same(event.candidate, action.candidate)
    || !same(event.correlation.featureId, action.correlation.featureId)
    || !same(event.correlation.requestId, action.correlation.requestId)
    || !same(event.correlation.sessionId, action.correlation.sessionId)
    || !notApplicable(event.correlation.packageId)
    || !notApplicable(event.correlation.dispatchId)
    || event.correlation.traceId !== action.correlation.actionId) {
    fail("GES-PAYLOAD-SCHEMA", "Governance action payload does not bind its envelope.");
  }
  return action;
}

export function assertPortablePayload(event, policy) {
  const stream = policy.streams.find((entry) => entry?.origin === event.origin);
  if (!stream || stream.storageProfile !== "repository-public-safe" || stream.personalIdentifiability !== "prohibited" || stream.contextualIdentifiability !== "prohibited") fail("GES-CAPTURE-DENIED", "Capture policy denies this portable event.");
  if (event.origin === "human") {
    // D-1's restricted attribution record can never reach this function at all:
    // assertIntent (the sole caller's precondition, governance-event-store.mjs:408)
    // already requires storageProfile === "repository-public-safe" for every
    // portable intent, and governance-event.mjs's envelope-shape check requires
    // the attribution schema to declare storageProfile === "restricted-machine-local".
    // The two are mutually exclusive, so an attribution-schema intent fails
    // GES-INTENT before assertPortablePayload ever runs; no guard is added here
    // (design §5.4 traces this and corrects an earlier draft that assumed a
    // second edit was needed).
    // The envelope's declared payload schema selects the validator, so a role
    // exception cannot be admitted through the plan-decision contract.
    const roleException = event.payloadSchema === "pipeline.human-role-exception-decision.v1";
    if (isHumanRoleExceptionDecision(event.payload) !== roleException) fail("GES-PAYLOAD-SCHEMA", "Human decision payload class does not match its declared envelope schema.");
    const decision = roleException ? validateHumanRoleExceptionDecision(event.payload) : validateHumanGovernanceDecision(event.payload);
    if (decision.scope.repositoryFingerprint !== event.repositoryFingerprint || decision.scope.candidate.commit !== event.candidate.commit || decision.scope.candidate.tree !== event.candidate.tree || event.eventType !== `human.${decision.event}`) fail("GES-PAYLOAD-SCHEMA", "Human decision payload does not bind its envelope.");
    if (typeof event.policy.capturePolicyDigest !== "string" || event.policy.capturePolicyDigest !== canonicalSha256(policy)) fail("GES-CAPTURE-POLICY-BINDING", "Event does not bind the effective capture policy.");
    return;
  }
  if (event.origin === "lifecycle") {
    if (event.payloadSchema === GOVERNANCE_ACTION_EVENT_SCHEMA) {
      assertGovernanceActionPayloadBinding(event);
      if (typeof event.policy.capturePolicyDigest !== "string" || event.policy.capturePolicyDigest !== canonicalSha256(policy)) fail("GES-CAPTURE-POLICY-BINDING", "Event does not bind the effective capture policy.");
      return;
    }
    let lifecycle;
    try { lifecycle = validateLifecycleGovernanceEvent(event.payload); }
    catch { fail("GES-PAYLOAD-SCHEMA", "Lifecycle payload is not closed or does not meet its schema."); }
    if (LEGACY_ACTION_KINDS.has(lifecycle.kind)) fail("GES-PAYLOAD-SCHEMA", "New lifecycle-v1 writes cannot encode governance action kinds.");
    if (lifecycle.candidate.commit !== event.candidate.commit || lifecycle.candidate.tree !== event.candidate.tree
      || lifecycle.correlation.packageId !== event.correlation.packageId
      || event.eventType !== `lifecycle.${lifecycle.kind}`) fail("GES-PAYLOAD-SCHEMA", "Lifecycle payload does not bind its envelope.");
    if (typeof event.policy.capturePolicyDigest !== "string" || event.policy.capturePolicyDigest !== canonicalSha256(policy)) fail("GES-CAPTURE-POLICY-BINDING", "Event does not bind the effective capture policy.");
    return;
  }
  if (event.origin === "agent") {
    let journal;
    try { journal = validateAgentDecisionEvent(event.payload); }
    catch { fail("GES-PAYLOAD-SCHEMA", "Agent decision payload is not closed or valid."); }
    if (journal.candidateDigest !== canonicalSha256(event.candidate) || event.eventType !== `agent.${journal.kind}`) fail("GES-PAYLOAD-SCHEMA", "Agent decision payload does not bind its envelope.");
    if (typeof event.policy.capturePolicyDigest !== "string" || event.policy.capturePolicyDigest !== canonicalSha256(policy)) fail("GES-CAPTURE-POLICY-BINDING", "Event does not bind the effective capture policy.");
    return;
  }
  const allowed = ["kind", "code"];
  if (!exactKeys(event.payload, allowed) || Object.values(event.payload).some((value) => typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/u.test(value))) fail("GES-PAYLOAD-SCHEMA", "Portable payload is not closed or contains unsafe text.");
  if (typeof event.policy.capturePolicyDigest !== "string" || event.policy.capturePolicyDigest !== canonicalSha256(policy)) fail("GES-CAPTURE-POLICY-BINDING", "Event does not bind the effective capture policy.");
}

export function streamFor(registry, streamId) {
  const stream = registry.streams.find((entry) => entry.streamId === streamId);
  if (!stream) fail("GES-STREAM", "The stream is not registered.");
  return stream;
}

export function assertIntent(intent, stream, repositoryFingerprint) {
  if (!isRecord(intent)) fail("GES-INTENT", "A closed event intent is required.");
  if ([...INTENT_OMITTED_FIELDS].some((field) => Object.hasOwn(intent, field))) fail("GES-INTENT-FIELDS", "Writer-owned envelope fields must be omitted from an intent.");
  const candidate = {
    ...intent,
    sequence: 1,
    previousEventDigest: null,
    payloadDigest: "0".repeat(64),
    eventDigest: "0".repeat(64),
  };
  const validation = validateGovernanceEventEnvelope(candidate, { verifyDigests: false });
  if (!validation.valid || candidate.repositoryFingerprint !== repositoryFingerprint || candidate.streamId !== stream.streamId
    || candidate.origin !== stream.origin || candidate.authorityClass !== stream.authorityClass
    || candidate.storageProfile !== "repository-public-safe") fail("GES-INTENT", "The event intent is invalid for this repository stream.");
  if (!isRecord(candidate.candidate) || typeof candidate.candidate.commit !== "string" || typeof candidate.candidate.tree !== "string") {
    fail("GES-CANDIDATE", "Portable append requires an exact candidate commit and tree for its receipt checkpoint.");
  }
  return candidate;
}

export function eventIntentDigest(event) {
  const intent = Object.fromEntries(Object.entries(event).filter(([key]) => !INTENT_OMITTED_FIELDS.has(key)));
  return canonicalSha256(intent);
}

export function receipt(event, outcome, requestDigest) {
  const eventPath = `governance/events/${event.streamId}/${event.sequence}-${event.eventId}.json`;
  return Object.freeze({
    schema: "pipeline.governance-event-receipt.v1",
    operation: "append",
    outcome,
    repositoryFingerprint: event.repositoryFingerprint,
    eventId: event.eventId,
    idempotencyKey: event.idempotencyKey,
    requestDigest,
    eventDigest: event.eventDigest,
    eventPath,
    readbackDigest: canonicalSha256(event),
    checkpoint: Object.freeze({
      repositoryFingerprint: event.repositoryFingerprint,
      streamId: event.streamId,
      sequence: event.sequence,
      eventDigest: event.eventDigest,
      candidateCommit: event.candidate.commit,
      candidateTree: event.candidate.tree,
    }),
  });
}

export async function readEvent(file) {
  await assertNoSymlink(file, { directory: false });
  let bytes;
  let value;
  try {
    bytes = await readFile(file);
    value = parseStrictJson(bytes);
  } catch { fail("GES-EVENT-JSON", "A canonical event is not strict JSON."); }
  const validation = validateGovernanceEventEnvelope(value);
  if (!validation.valid) fail("GES-EVENT-INVALID", "A canonical event failed envelope validation.");
  if (value.payloadSchema === GOVERNANCE_ACTION_EVENT_SCHEMA) assertGovernanceActionPayloadBinding(value);
  if (Buffer.from(`${canonicalizeJson(value)}\n`, "utf8").compare(bytes) !== 0) fail("GES-NONCANONICAL", "A canonical event does not contain exact canonical bytes.");
  return value;
}

/**
 * Validate one directory entry as a candidate canonical event for `stream`.
 * Shared by `scanStream` and `inspectStreamForForks` so every symlink,
 * path-safety, orphan-filtering, and envelope-path-binding check fires with
 * exactly one piece of code at any stream position, in either caller. Returns
 * null for an entry that is not a candidate event (lock/guard/orphaned temp
 * file); throws on any unsafe or invalid entry; otherwise returns the parsed
 * `{ sequence, event }` pair, unvalidated against sibling entries.
 */
export async function readCandidateStreamEvent(root, registry, stream, streamId, entry, acceptedFingerprints) {
  if (entry.name === ".lock") return null;
  // The advisory acquisition guard is deliberately non-authoritative.  It
  // serializes lock acquisition and stale-lock recovery only; a lingering
  // regular guard file must never make a committed event prefix unreadable.
  if (entry.name === STREAM_LOCK_GUARD_FILE && entry.isFile()) return null;
  // A writer publishes only after rename.  Its own unlinked temporary bytes
  // are never authority and must not make a valid committed prefix unreadable.
  if (TEMPORARY_EVENT_FILE.test(entry.name) && entry.isFile()) return null;
  if (entry.isSymbolicLink()) fail("GES-SYMLINK", "Symbolic links are forbidden in governance storage.");
  const match = EVENT_FILE.exec(entry.name);
  if (!match || !entry.isFile()) fail("GES-UNSAFE-PATH", "The stream contains an unsafe or unrecognized path.");
  const event = await readEvent(repositoryPath(root, `${registry.storageRoot}/${stream.relativeRoot}/${entry.name}`));
  const sequence = Number(match[1]);
  if (event.sequence !== sequence || event.eventId !== match[2] || event.streamId !== streamId
    || !acceptedFingerprints.has(event.repositoryFingerprint)) fail("GES-EVENT-PATH", "Event path and envelope binding disagree.");
  return { sequence, event };
}

export async function scanStream(root, registry, streamId, acceptedFingerprints) {
  const stream = streamFor(registry, streamId);
  const streamRoot = repositoryPath(root, `${registry.storageRoot}/${stream.relativeRoot}`);
  await assertNoSymlinkAncestry(streamRoot);
  const entry = await lstatOrNull(streamRoot);
  if (!entry) return { stream, streamRoot, events: [] };
  await assertNoSymlink(streamRoot, { directory: true });
  const entries = await readdir(streamRoot, { withFileTypes: true });
  const bySequence = new Map();
  const byIdempotency = new Map();
  const events = [];
  for (const dirEntry of entries) {
    const candidate = await readCandidateStreamEvent(root, registry, stream, streamId, dirEntry, acceptedFingerprints);
    if (!candidate) continue;
    const { sequence, event } = candidate;
    if (bySequence.has(sequence)) fail("GES-FORK", "Multiple records claim one sequence.");
    if (byIdempotency.has(event.idempotencyKey)) {
      const prior = byIdempotency.get(event.idempotencyKey);
      if (prior.eventDigest !== event.eventDigest) fail("GES-IDEMPOTENCY-CONFLICT", "One idempotency key identifies conflicting records.");
      fail("GES-DUPLICATE", "Duplicate canonical records are forbidden.");
    }
    bySequence.set(sequence, event); byIdempotency.set(event.idempotencyKey, event); events.push(event);
  }
  events.sort((left, right) => left.sequence - right.sequence || left.eventId.localeCompare(right.eventId));
  let previous = null;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event.sequence !== index + 1 || event.previousEventDigest !== previous) fail("GES-CHAIN", "The canonical stream is not a contiguous hash chain.");
    previous = event.eventDigest;
  }
  return { stream, streamRoot, events };
}

// Native Windows refuses to open or fsync a directory (EPERM/EISDIR); the rename
// is already durable enough there.  Tolerate exactly those two codes on win32 only.
async function syncDirectory(directory, { open: openFn, platform }) {
  const tolerated = (error) => platform === "win32" && (error?.code === "EPERM" || error?.code === "EISDIR");
  let directoryHandle;
  try { directoryHandle = await openFn(directory, "r"); }
  catch (error) { if (tolerated(error)) return; throw error; }
  try { await directoryHandle.sync(); }
  catch (error) { if (!tolerated(error)) throw error; }
  finally { await directoryHandle.close(); }
}

export async function writeAtomic(target, bytes, io = {}) {
  const openFn = io.open ?? open;
  const platform = io.platform ?? process.platform;
  const directory = path.dirname(target);
  await assertNoSymlink(directory, { directory: true });
  const temporary = path.join(directory, `.${path.basename(target)}.${randomBytes(12).toString("hex")}.tmp`);
  let handle;
  try {
    handle = await openFn(temporary, "wx", 0o644);
    await handle.writeFile(bytes, "utf8");
    await handle.sync();
    await handle.close(); handle = null;
    await rename(temporary, target);
    await syncDirectory(directory, { open: openFn, platform });
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function removeLock(lock) {
  await unlink(lock).catch((error) => { if (error?.code !== "ENOENT") throw error; });
}

export async function isRecoverableDeadLock(lock) {
  const entry = await lstatOrNull(lock);
  if (!entry || !entry.isFile()) return false;
  let owner;
  try { owner = parseStrictJson(await readFile(lock)); } catch { return false; }
  if (!exactKeys(owner, ["schema", "pid"]) || owner.schema !== STREAM_LOCK_SCHEMA || !Number.isInteger(owner.pid) || owner.pid < 1) return false;
  try { process.kill(owner.pid, 0); return false; }
  catch (error) { return error?.code === "ESRCH"; }
}

/**
 * Hold a host advisory lock only while inspecting/reclaiming `.lock` or
 * creating a replacement.  POSIX releases it if this process crashes, so a
 * dead recovery owner cannot strand the stream.  Every stream acquirer uses
 * this same guard; therefore a dead `.lock` can be unlinked only while no
 * competing acquirer can replace it.
 */
export async function acquireStreamLockGuard(lock) {
  const guard = path.join(path.dirname(lock), STREAM_LOCK_GUARD_FILE);
  const entry = await lstatOrNull(guard);
  if (entry && (!entry.isFile() || entry.isSymbolicLink())) fail("GES-UNSAFE-PATH", "The stream contains an unsafe lock-guard path.");
  const command = nativeStreamLockGuardCommand(guard);
  return new Promise((resolve, reject) => {
    const child = spawn(command.file, command.args, { stdio: ["pipe", "pipe", "pipe"], env: command.env ?? process.env });
    const heldExitCode = command.heldExitCode ?? STREAM_LOCK_GUARD_HELD_EXIT;
    let ready = false;
    let output = "";
    let diagnostic = "";
    let settled = false;
    const rejectOnce = (error) => { if (!settled) { settled = true; reject(error); } };
    const waitForExit = () => new Promise((done) => child.once("exit", () => done()));
    child.once("error", (error) => rejectOnce(new GovernanceEventStoreError("GES-LOCK-RUNTIME", error.message)));
    // Always drain stderr (an unread full pipe would block the child) but keep
    // only a bounded head of it, so a guard that failed to start can say why.
    child.stderr.on("data", (chunk) => {
      if (diagnostic.length < STREAM_LOCK_GUARD_DIAGNOSTIC_LIMIT) diagnostic = `${diagnostic}${chunk.toString("utf8")}`.slice(0, STREAM_LOCK_GUARD_DIAGNOSTIC_LIMIT);
    });
    child.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
      if (!ready && STREAM_LOCK_GUARD_READY.test(output)) {
        ready = true;
        settled = true;
        resolve(Object.freeze({ release: async () => { const exited = waitForExit(); child.kill(); await exited; } }));
      }
    });
    // `close`, not `exit`: stderr must be fully read before it is quoted.
    child.once("close", (code, signal) => {
      if (ready) return;
      // Only the guard's own "somebody else holds the lock" exit is contention;
      // every other way of not becoming ready is a guard that failed to start.
      if (code === heldExitCode) {
        rejectOnce(new GovernanceEventStoreError("GES-LOCKED", "The stream is already being written."));
        return;
      }
      const reason = diagnostic.replace(/\s+/gu, " ").trim() || "no stderr output";
      rejectOnce(new GovernanceEventStoreError("GES-LOCK-RUNTIME", `The stream lock guard did not become ready (exit code ${code ?? "none"}${signal ? `, signal ${signal}` : ""}): ${reason}`));
    });
  });
}

// PowerShell writes CRLF and perl writes LF; the readiness line is either.
const STREAM_LOCK_GUARD_READY = /ready\r?\n/u;

const STREAM_LOCK_GUARD_DIAGNOSTIC_LIMIT = 2048;

// The perl guard exits 1 when flock() reports another holder (2 when it cannot
// open the file); a guard that reports anything else did not start.
const STREAM_LOCK_GUARD_HELD_EXIT = 1;

// The guard path travels in the environment, never in the command text:
// `powershell -Command` appends trailing arguments to the script, where a path
// is a parse error (which also exits 1, so it must not be a "held" signal).
const STREAM_LOCK_GUARD_PATH_ENV = "GES_STREAM_LOCK_GUARD_PATH";

const WIN32_STREAM_LOCK_GUARD_HELD_EXIT = 75;

function nativeStreamLockGuardCommand(guard) {
  if (process.platform === "win32") {
    // A FileStream opened with FileShare.None is the Windows equivalent of a
    // non-blocking advisory guard.  The child owns it until stdin closes.  A
    // sharing/lock violation (Win32 error 32/33) means another process holds
    // it; any other failure is reported on stderr with a different exit code.
    const script = `try{$s=[System.IO.File]::Open($env:${STREAM_LOCK_GUARD_PATH_ENV},[System.IO.FileMode]::OpenOrCreate,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::None)}catch{$e=$_.Exception;if($e.InnerException){$e=$e.InnerException};$h=$e.HResult -band 0xFFFF;if($h -eq 32 -or $h -eq 33){exit ${WIN32_STREAM_LOCK_GUARD_HELD_EXIT}};[Console]::Error.WriteLine($e.GetType().FullName+': '+$e.Message);exit 2};[Console]::Out.WriteLine('ready');[Console]::In.ReadLine()|Out-Null;$s.Dispose()`;
    return Object.freeze({ file: "powershell.exe", args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], env: Object.freeze({ ...process.env, [STREAM_LOCK_GUARD_PATH_ENV]: guard }), heldExitCode: WIN32_STREAM_LOCK_GUARD_HELD_EXIT });
  }
  if (process.platform === "darwin" || process.platform === "linux") {
    // Perl's built-in flock maps to the host POSIX advisory lock on both
    // declared Unix platforms, without depending on a Linux-only utility.
    const script = "$|=1; open my $fh, '+>>', $ARGV[0] or exit 2; flock($fh, 6) or exit 1; print \"ready\\n\"; <STDIN>; close $fh;";
    return Object.freeze({ file: "/usr/bin/perl", args: ["-e", script, guard] });
  }
  fail("GES-LOCK-PLATFORM", "The host platform has no configured native stream-lock guard.");
}

export async function removeOrphanedTemporaryEvents(streamRoot) {
  const entries = await readdir(streamRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (TEMPORARY_EVENT_FILE.test(entry.name) && entry.isFile()) await unlink(path.join(streamRoot, entry.name));
  }
}
