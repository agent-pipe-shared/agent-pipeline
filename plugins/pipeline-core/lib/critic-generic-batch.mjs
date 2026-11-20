// SPDX-License-Identifier: SUL-1.0
/** Persistent accounting for Coordinator-declared generic work. No native semantic attestation. */
import { randomBytes, createHash } from "node:crypto";
import { constants, closeSync, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync,
  openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { derivePoGateRepositoryFingerprint } from "./po-gate-authority.mjs";
import { assessWindowsPrivatePath, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { admitReviewAttempt, sha256Canonical, CRITIC_DISPATCH_LIMITS } from "./review-economy.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { createDiagnosticBundle } from "./critic-diagnostic-packet.mjs";
import { isSafeTaskId } from "./dispatch-record.mjs";
import { createLocalDispatchEvidenceBinding, evaluateSignedQualityImportReviewAdmission } from "../scripts/check-critic-skip-coverage.mjs";
import { canonicalJson, sha256, readConsumedSessionAdmission } from "./critic-packet-preflight-read.mjs";
import { normalizePacketPath, inspectCandidatePacket, inspectClaimedCandidatePacket } from "./critic-packet-checkout.mjs";
import { readCriticCourseAdmission } from "./critic-course-admission.mjs";
import { receiptMatchesVerdict } from "./critic-round-pass.mjs";

export const GENERIC_CRITIC_BATCH_SCHEMA = "pipeline.critic-generic-batch.v1";
export const GENERIC_CRITIC_BATCH_V2_SCHEMA = "pipeline.critic-generic-batch.v2";
export const GENERIC_CRITIC_MEMBER_SCHEMA = "pipeline.critic-generic-batch-member.v1";
export const GENERIC_CRITIC_RESERVATION_SCHEMA = "pipeline.critic-generic-batch-reservation.v1";
const SHA = /^[a-f0-9]{64}$/u;
const ID = /^[a-f0-9]{32}$/u;
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const DECLARATION = ["taskId", "baseCommit", "candidateCommit", "logicalWorkIds", "specPath", "guardrailPaths", "signedQualityImportAnchor"];
const CORRECTION = [...DECLARATION, "changedBehaviorClaims", "pathInvariantMap", "coordinatorImpactConfirmed", "impactAmbiguous", "evidencePaths"];
// PO decision 2026-11-17 (AC-108): a correction request no longer supplies trustBoundaryChanged; a request that still carries it (an old one) is accepted and the value is ignored.
const LEGACY_CORRECTION_KEY = "trustBoundaryChanged";
const MEMBER = ["schema", "batchId", "registrationSha256", "kind", "logicalWorkIds", "target", "parent", "range", "delta", "recordSha256"];
const REGISTRATION = ["schema", "batchId", "repositoryFingerprint", "declaredScope", "originTargets", "registrationSha256"];
const RESERVATION = ["schema", "batchId", "registrationSha256", "ordinal", "mode", "packetId", "packetDigest", "claimSha256", "preflightSha256", "memberSha256", "parent", "candidate", "range", "deltaEvidenceSha256", "sourceSha256", "decisionSha256"];
const eq = (a, b) => canonicalJson(a) === canonicalJson(b);
const packetDigest = value => sha256(canonicalJson(value));
let activeTransaction = null;
const exact = (v, keys) => v !== null && typeof v === "object" && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export class GenericCriticBatchError extends Error {
  constructor(code, detail, releaseActions = null) { super(detail ?? "Generic Critic batch is unavailable or refused."); this.name = "GenericCriticBatchError"; this.code = code; this.detail = detail ?? null; this.releaseActions = releaseActions; }
}
function fail(code, detail, releaseActions = null) { throw new GenericCriticBatchError(code, detail, releaseActions); }
function shape(v, keys) { if (!exact(v, keys)) fail("CGB-SHAPE"); }
function ref(v) { shape(v, ["batchId", "registrationSha256"]); if (!ID.test(v.batchId) || !SHA.test(v.registrationSha256)) fail("CGB-SHAPE"); return v; }
function paths(v, max = 128) {
  if (!Array.isArray(v) || v.length < 1 || v.length > max) fail("CGB-BOUND");
  const values = v.map(x => normalizePacketPath(x));
  if (new Set(values).size !== values.length) fail("CGB-SHAPE");
  return values.sort(compare);
}
function logical(v) {
  const values = paths(v);
  if (values.some(x => x.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u.test(x))) fail("CGB-SHAPE");
  return values;
}
function samePhysical(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.nlink === b.nlink
    && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}
function directory(p) {
  const s = lstatSync(p);
  if (!s.isDirectory() || s.isSymbolicLink() || realpathSync(p) !== resolve(p)
    || (process.platform !== "win32" && ((s.mode & 0o777) !== 0o700 || (process.getuid && s.uid !== process.getuid())))
    || (process.platform === "win32" && assessWindowsPrivatePath(p).status !== "secure")) fail("CGB-PHYSICAL");
  return s;
}
function createDirectory(p) {
  if (!existsSync(p)) {
    mkdirSync(p, { mode: 0o700 });
    if (activeTransaction) activeTransaction.dirty = true;
    if (process.platform === "win32" && hardenWindowsPrivateDirectory(p).status !== "secure") fail("CGB-PHYSICAL");
  }
  directory(p);
}
function stableJson(p) {
  directory(dirname(p));
  const before = lstatSync(p);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > 8 * 1024 * 1024
    || (process.platform !== "win32" && ((before.mode & 0o777) !== 0o600 || (process.getuid && before.uid !== process.getuid())))
    || (process.platform === "win32" && assessWindowsPrivatePath(p).status !== "secure")) fail("CGB-PHYSICAL");
  const fd = openSync(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if (!samePhysical(before, fstatSync(fd))) fail("CGB-PHYSICAL");
    const bytes = readFileSync(fd);
    if (!samePhysical(before, fstatSync(fd)) || !samePhysical(before, lstatSync(p))) fail("CGB-STALE");
    const value = JSON.parse(bytes.toString("utf8"));
    if (!bytes.equals(Buffer.from(canonicalJson(value)))) fail("CGB-PHYSICAL");
    return value;
  } catch (error) { if (error instanceof GenericCriticBatchError) throw error; fail("CGB-PHYSICAL"); }
  finally { closeSync(fd); }
}
function durable(p, value) {
  directory(dirname(p));
  const fd = openSync(p, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  if (activeTransaction) activeTransaction.dirty = true;
  try {
    writeFileSync(fd, canonicalJson(value));
    try { genericCriticBatchIo.fsyncFileFn(fd); } catch (error) { physicalStep("file-fsync", error); }
  } finally { closeSync(fd); }
  if (!eq(stableJson(p), value)) fail("CGB-STALE");
  let parent;
  try {
    parent = openSync(dirname(p), constants.O_RDONLY);
    genericCriticBatchIo.fsyncDirFn(parent);
  } catch (error) {
    // Windows cannot fsync a directory handle (EPERM); the file fsync above stays strict and every other
    // directory error, and EPERM on any other platform, still fails.
    if (!(genericCriticBatchIo.platform === "win32" && error?.code === "EPERM")) physicalStep("directory-fsync", error);
  } finally { if (parent !== undefined) closeSync(parent); }
}
/** Test seam (mutable, restored by tests): the public functions take exact-shape inputs, so deps cannot ride on them. */
export const genericCriticBatchIo = { platform: process.platform, fsyncFileFn: fsyncSync, fsyncDirFn: fsyncSync };
function physicalStep(step, error) {
  const refusal = new GenericCriticBatchError("CGB-PHYSICAL");
  refusal.cause = typeof error?.code === "string" ? error.code : typeof error?.name === "string" ? error.name : "unknown";
  refusal.step = step;
  throw refusal;
}
function git(root, args) {
  const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000, maxBuffer: 32 * 1024 * 1024 });
  if (!isSuccessfulSpawn(r)) fail("CGB-TARGET");
  return String(r.stdout);
}
function context(repoRoot, controlRoot, create = false) {
  const repo = discoverRepository(realpathSync(repoRoot));
  const canonical = join(realpathSync(repo.commonDir), "agent-pipeline", "critic-packets");
  if (resolve(controlRoot) !== canonical || realpathSync(controlRoot) !== canonical) fail("CGB-CONTROL");
  directory(dirname(canonical)); directory(canonical);
  const root = join(canonical, "generic-batches");
  if (create) createDirectory(root); else if (!existsSync(root)) fail("CGB-REGISTRATION-REQUIRED");
  directory(root);
  const fingerprint = derivePoGateRepositoryFingerprint({ gitCommonDir: repo.commonDir, primaryRoot: repo.primaryRoot });
  const repository = { schema: "pipeline.critic-generic-repository.v1", repoRoot: realpathSync(repo.primaryRoot), commonDir: realpathSync(repo.commonDir), repositoryFingerprint: fingerprint };
  return { root, controlRoot: canonical, fingerprint, repository,
    namespace: [canonical, root].map(p => ({ p, dev: directory(p).dev, ino: directory(p).ino })) };
}
function assertNamespace(c) {
  for (const binding of c.namespace) {
    const current = directory(binding.p);
    if (current.dev !== binding.dev || current.ino !== binding.ino) fail("CGB-PHYSICAL");
  }
}
function readContext(controlRoot) {
  const p = resolve(controlRoot);
  directory(dirname(p)); directory(p); directory(join(p, "generic-batches"));
  const stored = stableJson(join(p, "generic-batches", "repository.json"));
  shape(stored, ["schema", "repoRoot", "commonDir", "repositoryFingerprint"]);
  if (stored.schema !== "pipeline.critic-generic-repository.v1") fail("CGB-CONTROL");
  const c = context(stored.repoRoot, p);
  if (!eq(stored, c.repository)) fail("CGB-CONTROL");
  return c;
}
function transaction(c, action) {
  const lock = join(c.root, "transaction.lock");
  try { mkdirSync(lock, { mode: 0o700 }); } catch (error) { if (error.code === "EEXIST") fail("CGB-HELD", HELD_LOCK_DETAIL); throw error; }
  const held = directory(lock);
  if (activeTransaction !== null) fail("CGB-HELD", HELD_LOCK_DETAIL);
  const owner = lockOwnerRecord(); const ownerPath = join(lock, LOCK_OWNER_FILE);
  try { writeLockOwner(ownerPath, owner); }
  catch (error) { try { unlinkSync(ownerPath); } catch {} try { rmdirSync(lock); } catch {} throw error; }
  const txn = { dirty: false, root:c.root }; activeTransaction = txn;
  let completed = false;
  try { const result = action(); completed = true; return result; }
  finally {
    // Failed/partial transactions retain the exact lock: no unsupported takeover or refund.
    activeTransaction = null;
    if (completed || !txn.dirty) {
      const current = directory(lock);
      if (current.dev !== held.dev || current.ino !== held.ino) fail("CGB-PHYSICAL");
      if (readLockOwner(lock).record?.nonce !== owner.nonce) fail("CGB-PHYSICAL");
      unlinkSync(ownerPath);
      rmdirSync(lock);
    }
  }
}
// Owner identity of a held transaction lock. mkdir stays the only exclusion primitive; the record
// exists so a later recovery can prove the owner is gone on this same host. It mirrors the audit-lock
// owner semantics of the human-guard override (those helpers are a guard test seam, so not imported).
const LOCK_OWNER_FILE = "owner.json";
const LOCK_OWNER_SCHEMA = "pipeline.critic-generic-batch-lock-owner.v1";
const LOCK_OWNER_KEYS = ["schema", "platform", "hostId", "machineId", "bootId", "pidNamespace", "pid", "processStart", "nonce"];
const HEX64 = /^[0-9a-f]{64}$/u;
function digestText(text) { return createHash("sha256").update(text).digest("hex"); }
function readSmall(path) { try { return readFileSync(path, "utf8").trim(); } catch { return null; } }
function procStartTicks(pid) {
  try { const text = readFileSync(`/proc/${pid}/stat`, "utf8"); return text.slice(text.lastIndexOf(")") + 2).trim().split(/\s+/u)[19] ?? null; }
  catch (error) { return error.code === "ENOENT" ? false : null; }
}
function hostIdentity() {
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
function lockOwnerRecord() {
  const start = process.platform === "linux" ? procStartTicks(process.pid) : null;
  return { schema: LOCK_OWNER_SCHEMA, ...hostIdentity(), pid: process.pid, processStart: typeof start === "string" ? start : null, nonce: randomBytes(32).toString("hex") };
}
function writeLockOwner(path, record) {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  try { writeFileSync(fd, canonicalJson(record)); fsyncSync(fd); } finally { closeSync(fd); }
}
/** Bytes digest plus a validated record; record is null when missing, unreadable or malformed. */
function readLockOwner(lock) {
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
/** "gone" only with positive proof on this same host; "live", "foreign" and "unproven" all keep the hold. */
function judgeLockOwner(record) {
  const here = hostIdentity();
  if (record.platform !== here.platform || record.hostId !== here.hostId || record.machineId !== here.machineId) return "foreign";
  if (record.pidNamespace !== here.pidNamespace) return "foreign";
  if (here.platform === "linux") {
    if (record.bootId === null || here.bootId === null) return "unproven";
    if (record.bootId !== here.bootId) return "gone";
    if (record.processStart === null) return "unproven";
    const start = procStartTicks(record.pid);
    if (start === null) return "unproven";
    return start === false || start !== record.processStart ? "gone" : "live";
  }
  if (here.platform === "win32") {
    try { process.kill(record.pid, 0); return "live"; } catch (error) { return error.code === "ESRCH" ? "gone" : "live"; }
  }
  return "unproven";
}
// The refusal of a held transaction lock names the sanctioned recovery verbs (D61), as the packet-held refusal names release.
const HELD_LOCK_DETAIL = "The generic batch store transaction lock is held; if its owner process is gone, inspect it with the session-critic-finalizer inspect-batch-recovery verb (--root <repo>) and release an abandoned empty-store lock with the recover-batch verb (--root <repo> --request <file> carrying the inspected digestSha256).";
function unlocked(c) { assertNamespace(c); if (existsSync(join(c.root, "transaction.lock"))) fail("CGB-HELD", HELD_LOCK_DETAIL); }
function ensureStore(c) {
  for (const name of ["logical", "origins"]) createDirectory(join(c.root, name));
  const p = join(c.root, "repository.json");
  if (existsSync(p)) { if (!eq(stableJson(p), c.repository)) fail("CGB-CONTROL"); }
  else durable(p, c.repository);
}
function reference(root, commit, p, role = "spec") {
  p = normalizePacketPath(p);
  // C20 w252 (G20-10, Codex greenfield): the bare "Generic Critic batch is unavailable or refused" sent the session into the source to
  // find that one `--guardrail .claude/settings.json` was the cause. Name the path, its role and the rule. Repository-relative only.
  if ((p.startsWith(".") && !(role === "guardrail" && [".claude/pipeline.yaml", ".claude/pipeline.json"].includes(p)))
    || p.startsWith("scratch/") || p.startsWith("evidence/")) {
    fail("CGB-REFERENCE", `CGB-REFERENCE: the ${role} path ${JSON.stringify(p)} cannot be a Critic reference. A reference must be a committed file outside scratch/ and evidence/ with no hidden (dot) segment; the only hidden guardrails admitted are .claude/pipeline.yaml and .claude/pipeline.json. Remove it from the request (or name the committed file it stands for) and retry.`);
  }
  const row = git(root, ["ls-tree", "-z", commit, "--", p]);
  const match = /^(100644|100755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\0]+)\0$/u.exec(row);
  if (!match || match[3] !== p) {
    fail("CGB-REFERENCE", `CGB-REFERENCE: the ${role} path ${JSON.stringify(p)} is not a regular committed file at ${commit}. Commit it first, or remove it from the request, then retry.`);
  }
  const bytes = git(root, ["show", `${commit}:${p}`]);
  return { path: p, commit, blobOid: match[2], sha256: sha256(bytes) };
}
function sourceTarget(root, declaration) {
  const anchor = declaration.signedQualityImportAnchor;
  if (anchor === null) {
    const b = createLocalDispatchEvidenceBinding({ root, taskId: declaration.taskId, baseCommit: declaration.baseCommit, reviewCandidateCommit: declaration.candidateCommit });
    return { kind: b.assurance === "orchestrator-attested" ? "orchestrator-attested-delivery" : "authored-delivery", taskId: b.taskId, recordPath: b.recordPath, recordSha256: b.recordSha256, sourceCandidateCommit: b.sourceCandidateCommit };
  }
  shape(anchor, ["schema", "intentSha256", "integrationCommit"]);
  if (anchor.schema !== "pipeline.signed-quality-import-review-anchor.v1" || !SHA.test(anchor.intentSha256) || !OID.test(anchor.integrationCommit)
    || declaration.taskId !== `signed-import-${anchor.intentSha256}`) fail("CGB-TARGET");
  const admitted = evaluateSignedQualityImportReviewAdmission({ root, anchor: { ...anchor, baseCommit: declaration.baseCommit, candidateCommit: declaration.candidateCommit, taskId: declaration.taskId } });
  if (!admitted.ok || admitted.code !== "signed-quality-import-review-admitted") fail("CGB-TARGET");
  return { kind: "signed-quality-import", intentSha256: anchor.intentSha256, integrationCommit: anchor.integrationCommit };
}
function declarationSource(root, d, correction = false) {
  const keys = correction ? [...CORRECTION, ...(Object.hasOwn(d ?? {}, LEGACY_CORRECTION_KEY) ? [LEGACY_CORRECTION_KEY] : [])] : DECLARATION;
  if (!Object.hasOwn(d ?? {}, "reviewUnitPath")) fail("CGB-REVIEW-UNIT-REQUIRED");
  shape(d, [...keys, "reviewUnitPath"]);
  if (!isSafeTaskId(d.taskId) || !OID.test(d.baseCommit) || !OID.test(d.candidateCommit)) fail("CGB-SHAPE");
  if (git(root, ["cat-file", "-t", d.candidateCommit]).trim() !== "commit") fail("CGB-TARGET");
  const work = logical(d.logicalWorkIds);
  const spec = reference(root, d.candidateCommit, d.specPath);
  const guards = paths(d.guardrailPaths).map(p => reference(root, d.candidateCommit, p, "guardrail"));
  const tree = git(root, ["rev-parse", `${d.candidateCommit}^{tree}`]).trim();
  if (!OID.test(tree)) fail("CGB-TARGET");
  const reviewUnit = reviewUnitSource(root, d, work);
  return { target: sourceTarget(root, d), scope: { logicalWorkIds: work, specification: spec, guardrails: guards, reviewUnit }, range: { base: d.baseCommit, commit: d.candidateCommit, tree } };
}
function reviewUnitSource(root, d, work) {
  // A committed declaration proves ordering and bindings, not semantic coherence.
  const declarationCommit = Object.hasOwn(d, "declarationCommit") ? d.declarationCommit : d.baseCommit;
  if (typeof declarationCommit !== "string" || !OID.test(declarationCommit)) fail("CGB-REVIEW-UNIT-BINDING");
  try { if (git(root, ["cat-file", "-t", declarationCommit]).trim() !== "commit") fail("CGB-REVIEW-UNIT-BINDING"); }
  catch (error) { if (error?.code === "CGB-REVIEW-UNIT-BINDING") throw error; fail("CGB-REVIEW-UNIT-BINDING"); }
  const before = reference(root, declarationCommit, d.reviewUnitPath);
  const current = reference(root, d.candidateCommit, d.reviewUnitPath);
  if (before.blobOid !== current.blobOid) fail("CGB-REVIEW-UNIT-BINDING");
  let declaration;
  try { declaration = JSON.parse(git(root, ["show", `${declarationCommit}:${before.path}`])); }
  catch { fail("CGB-REVIEW-UNIT-SHAPE"); }
  shape(declaration, ["schema", "kind", "purpose", "specPath", "logicalWorkIds", "criterionIds", "deliveryBoundary", "singletonRationale"]);
  if (declaration.schema !== "pipeline.critic-review-unit.v1"
    || !["feature-section", "related-fixes", "independent-delivery", "urgent-isolated-risk"].includes(declaration.kind)
    || typeof declaration.purpose !== "string" || declaration.purpose.trim().length === 0 || declaration.purpose.length > 2048
    || !eq(logical(declaration.logicalWorkIds), work) || declaration.specPath !== d.specPath) fail("CGB-REVIEW-UNIT-BINDING");
  const criteria = logical(declaration.criterionIds);
  const spec = git(root, ["show", `${declarationCommit}:${normalizePacketPath(d.specPath)}`]);
  if (criteria.some(id => !spec.includes(id))) fail("CGB-REVIEW-UNIT-BINDING");
  const exception = ["independent-delivery", "urgent-isolated-risk"].includes(declaration.kind);
  if ((work.length === 1 && !exception) || (exception && (typeof declaration.singletonRationale !== "string"
    || declaration.singletonRationale.trim().length === 0 || declaration.singletonRationale.length > 2048))
    || (!exception && declaration.singletonRationale !== null)) fail("CGB-SINGLETON-RATIONALE");
  shape(declaration.deliveryBoundary, ["mainRef"]);
  const repo = discoverRepository(realpathSync(root));
  const primaryRef = git(repo.primaryRoot, ["symbolic-ref", "HEAD"]).trim();
  // A feat/ mainRef is admitted only while the primary checkout is on main (candidate ancestry is checked below).
  const mainRef = declaration.deliveryBoundary.mainRef;
  const featOnMain = typeof mainRef === "string" && /^refs\/heads\/feat\/[^\s]+$/u.test(mainRef) && primaryRef === "refs/heads/main";
  if ((mainRef !== primaryRef && !featOnMain) || !primaryRef.startsWith("refs/heads/")) fail("CGB-MAIN-INTEGRATION");
  try { git(root, ["merge-base", "--is-ancestor", declarationCommit, d.candidateCommit]); }
  catch { fail("CGB-REVIEW-UNIT-BINDING"); }
  git(root, ["merge-base", "--is-ancestor", d.baseCommit, d.candidateCommit]);
  try { git(root, ["merge-base", "--is-ancestor", d.candidateCommit, primaryRef]); }
  catch { fail("CGB-MAIN-INTEGRATION"); }
  return { reference: before, declaration };
}
function targetForPacket(packet) {
  const b = packet.coordinatorOnly?.localDispatchEvidence;
  if (b) return { kind: b.assurance === "orchestrator-attested" ? "orchestrator-attested-delivery" : "authored-delivery", taskId: b.taskId, recordPath: b.recordPath, recordSha256: b.recordSha256, sourceCandidateCommit: b.sourceCandidateCommit };
  const a = packet.coordinatorOnly?.signedQualityImportAnchor;
  if (a) return { kind: "signed-quality-import", intentSha256: a.intentSha256, integrationCommit: a.integrationCommit };
  fail("CGB-TARGET");
}
function indexPath(c, kind, identity) { return join(c.root, kind, `${sha256Canonical(identity)}.json`); }
function indexValue(batchRef, kind, identity) { return { schema: "pipeline.critic-generic-index.v1", kind, identity, batchRef }; }
function boundIndex(c, kind, identity, batchRef) {
  const p = indexPath(c, kind, identity);
  if (!existsSync(p) || !eq(stableJson(p), indexValue(batchRef, kind, identity))) fail("CGB-MEMBER");
}
function publishIndex(c, kind, identity, batchRef) {
  const p = indexPath(c, kind, identity), value = indexValue(batchRef, kind, identity);
  if (existsSync(p)) { if (!eq(stableJson(p), value)) fail("CGB-CONFLICT"); }
  else durable(p, value);
}
function registration(c, batchRef) {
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
function member(c, batchRef, memberSha256) {
  if (!SHA.test(memberSha256)) fail("CGB-SHAPE");
  const r = registration(c, batchRef);
  const m = stableJson(join(r.dir, "members", `${memberSha256}.json`));
  shape(m, MEMBER);
  const { recordSha256, ...subject } = m;
  if (m.schema !== GENERIC_CRITIC_MEMBER_SCHEMA || m.batchId !== batchRef.batchId || m.registrationSha256 !== batchRef.registrationSha256
    || sha256Canonical(subject) !== recordSha256 || recordSha256 !== memberSha256 || !["origin", "correction"].includes(m.kind)
    || !eq(m.logicalWorkIds, r.value.declaredScope.logicalWorkIds)) fail("CGB-MEMBER");
  boundIndex(c, "origins", m.target, batchRef);
  if (!eq(stableJson(join(r.dir, "members", `${memberSha256}.complete.json`)), { schema: "pipeline.critic-generic-member-complete.v1", memberSha256 })) fail("CGB-HELD");
  return { registration: r.value, dir: r.dir, value: m };
}
function retainedUnadoptedPacket(c, target, taskId) {
  const rows = readdirSync(c.controlRoot);
  if (rows.length > 4096) fail("CGB-BOUND");
  for (const id of rows.filter(p => ID.test(p))) {
    const p = join(c.controlRoot, id, "packet.json");
    if (!existsSync(p)) continue;
    const packet = stableJson(p);
    if (packet.request?.taskId === taskId || eq(targetForPacket(packet), target)) return id;
  }
  return null;
}
function writeMember(c, batchRef, value) {
  const m = { ...value, recordSha256: sha256Canonical(value) };
  const dir = join(c.root, batchRef.batchId, "members");
  const p = join(dir, `${m.recordSha256}.json`);
  const replay = existsSync(p);
  if (replay) { if (!eq(stableJson(p), m)) fail("CGB-STALE"); }
  else durable(p, m);
  publishIndex(c, "origins", m.target, batchRef);
  const complete = join(dir, `${m.recordSha256}.complete.json`);
  const completion = { schema: "pipeline.critic-generic-member-complete.v1", memberSha256: m.recordSha256 };
  if (!existsSync(complete)) durable(complete, completion);
  else if (!eq(stableJson(complete), completion)) fail("CGB-STALE");
  return { batchRef, memberSha256: m.recordSha256, replay };
}
function registerBatch(input) {
  shape(input, ["repoRoot", "controlRoot", "declaration"]);
  const s = declarationSource(input.repoRoot, input.declaration);
  const c = context(input.repoRoot, input.controlRoot, true);
  return transaction(c, () => {
    const hits = [...s.scope.logicalWorkIds.map(id => indexPath(c, "logical", id)), indexPath(c, "origins", s.target)]
      .filter(p => existsSync(p)).map(p => stableJson(p));
    if (hits.length) {
      const batchRef = ref(hits[0].batchRef);
      if (!hits.every(h => eq(h.batchRef, batchRef))) fail("CGB-CONFLICT");
      const r = registration(c, batchRef);
      if (!eq(r.value.declaredScope, s.scope) || !eq(r.value.originTargets, [s.target])) fail("CGB-CONFLICT");
      const origin = { schema: GENERIC_CRITIC_MEMBER_SCHEMA, ...batchRef, kind: "origin", logicalWorkIds: s.scope.logicalWorkIds, target: s.target, parent: null, range: s.range, delta: null };
      const found = member(c, batchRef, sha256Canonical(origin));
      return { batchRef, memberSha256: found.value.recordSha256, replay: true };
    }
    const heldPacketId = retainedUnadoptedPacket(c, s.target, input.declaration.taskId);
    if (heldPacketId !== null) fail("CGB-HELD", `A packet of another admission holds this review unit (packet ${heldPacketId}); release it with the session-critic-finalizer release verb (packetId and reason) or resume it with admit for the same task and candidate.`);
    ensureStore(c);
    const batchId = randomBytes(16).toString("hex");
    const subject = { schema: GENERIC_CRITIC_BATCH_V2_SCHEMA, batchId, repositoryFingerprint: c.fingerprint, declaredScope: s.scope, originTargets: [s.target] };
    const batchRef = { batchId, registrationSha256: sha256Canonical(subject) };
    createDirectory(join(c.root, batchId)); createDirectory(join(c.root, batchId, "members"));
    durable(join(c.root, batchId, "registration.json"), { ...subject, registrationSha256: batchRef.registrationSha256 });
    for (const id of s.scope.logicalWorkIds) publishIndex(c, "logical", id, batchRef);
    const result = writeMember(c, batchRef, { schema: GENERIC_CRITIC_MEMBER_SCHEMA, ...batchRef, kind: "origin", logicalWorkIds: s.scope.logicalWorkIds, target: s.target, parent: null, range: s.range, delta: null });
    durable(join(c.root, batchId, "registration-complete.json"), { schema: "pipeline.critic-generic-registration-complete.v1", batchRef });
    if (!eq(s, declarationSource(input.repoRoot, input.declaration))) fail("CGB-STALE");
    return result;
  });
}
// D204: a full round after round 1 (the fallback of a delta request that moves a trust boundary) carries its number, so it never reuses the round-1 file.
function reservationFile(mode, ordinal) { return (mode === "full" && ordinal === 1) || (mode === "delta" && ordinal === 2) ? `${mode}-admission.json` : `${mode}-${ordinal}-admission.json`; }
function reservationAt(dir, mode, ordinal = mode === "full" ? 1 : 2) {
  const p = join(dir, reservationFile(mode, ordinal));
  if (!existsSync(p)) return null;
  const r = stableJson(p); shape(r, RESERVATION);
  if (r.schema !== GENERIC_CRITIC_RESERVATION_SCHEMA || r.mode !== mode || r.ordinal !== ordinal
    || !ID.test(r.packetId) || !SHA.test(r.packetDigest) || !SHA.test(r.claimSha256) || !SHA.test(r.preflightSha256)
    || !SHA.test(r.sourceSha256) || !SHA.test(r.decisionSha256)) fail("CGB-RESERVATION");
  return r;
}
// D190: the PO decision removed the round cap for diff rounds; this bound only protects against a corrupt directory.
const MAX_BATCH_DELTA_ORDINAL = 4096;
function reservations(dir) {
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
function consumedParent(c, r, requested) {
  if (requested) {
    shape(requested, ["packetId", "packetDigest", "receiptSha256"]);
    if (requested.packetId !== r.packetId || requested.packetDigest !== r.packetDigest || !SHA.test(requested.receiptSha256)) fail("CGB-PARENT");
  }
  let p;
  try { p = readConsumedSessionAdmission({ controlRoot: c.controlRoot, packetId: r.packetId }); }
  catch { fail("CGB-HELD"); }
  const receiptSha256 = packetDigest(p.receipt);
  if (packetDigest(p.packet) !== r.packetDigest || p.admission.claimSha256 !== r.claimSha256
    || p.admission.preflightSha256 !== r.preflightSha256 || p.admission.courseSourceSha256 !== r.sourceSha256
    || p.admission.courseDecisionSha256 !== r.decisionSha256 || (requested && requested.receiptSha256 !== receiptSha256)
    || typeof p.result?.verdict?.pass !== "boolean" || !receiptMatchesVerdict(p.receipt.reviewPass, p.result.verdict)) fail("CGB-PARENT");
  return { ...p, parent: { packetId: r.packetId, packetDigest: r.packetDigest, receiptSha256 } };
}
function deltaSource(root, s, correction, parent, round) {
  if (s.range.base !== parent.packet.candidate.commit) fail("CGB-DELTA");
  git(root, ["merge-base", "--is-ancestor", s.range.base, s.range.commit]);
  const changedPaths = git(root, ["diff", "--name-only", "-z", s.range.base, s.range.commit, "--"]).split("\0").filter(Boolean).map(normalizePacketPath).sort(compare);
  const commits = git(root, ["rev-list", "--reverse", `${s.range.base}..${s.range.commit}`]).trim().split("\n").filter(Boolean);
  // D190: no correction-commit count refuses a diff round.
  const attempt = { round, correctionCommits: commits.length, requestedMode: "delta", base: s.range.base, head: s.range.commit, tree: s.range.tree,
    changedPaths, changedBehaviorClaims: correction.changedBehaviorClaims, priorReceipt: { id: `critic-${parent.parent.packetId}`, sha256: parent.parent.receiptSha256 },
    pathInvariantMap: correction.pathInvariantMap, pathInvariantMapSha256: sha256Canonical(correction.pathInvariantMap),
    coordinatorImpactConfirmed: correction.coordinatorImpactConfirmed, ...(Object.hasOwn(correction, LEGACY_CORRECTION_KEY) ? { [LEGACY_CORRECTION_KEY]: correction[LEGACY_CORRECTION_KEY] } : {}), impactAmbiguous: correction.impactAmbiguous };
  const admitted = admitReviewAttempt(attempt);
  if (!admitted.ok || admitted.mode !== "delta") fail("CGB-DELTA");
  const diagnosticBundle = createDiagnosticBundle({ root, candidate: { commit: s.range.commit, tree: s.range.tree }, evidencePaths: correction.evidencePaths,
    spec: { path: s.scope.specification.path, sha256: s.scope.specification.sha256 }, guardrails: s.scope.guardrails.map(({ path, sha256 }) => ({ path, sha256 })) });
  if (diagnosticBundle.items.some(i => i.status.fullVerify === "failed" || i.status.targeted === "failed")
    || !diagnosticBundle.items.some(i => i.status.fullVerify === "passed" || i.status.targeted === "passed")) fail("CGB-DELTA");
  return { attempt, diagnosticBundle, sourceScope: s.scope };
}
function appendCorrection(input) {
  shape(input, ["repoRoot", "controlRoot", "batchRef", "parent", "correction"]);
  const c = context(input.repoRoot, input.controlRoot);
  const s = declarationSource(input.repoRoot, input.correction, true);
  return transaction(c, () => {
    const r = registration(c, ref(input.batchRef));
    if (!eq(s.scope.logicalWorkIds, r.value.declaredScope.logicalWorkIds)
      || r.value.schema !== GENERIC_CRITIC_BATCH_V2_SCHEMA
      || !eq(s.scope.reviewUnit.declaration, r.value.declaredScope.reviewUnit.declaration)
      || s.scope.reviewUnit.reference.path !== r.value.declaredScope.reviewUnit.reference.path
      || s.scope.reviewUnit.reference.blobOid !== r.value.declaredScope.reviewUnit.reference.blobOid
      || !eq(s.scope.guardrails.map(x => x.path), r.value.declaredScope.guardrails.map(x => x.path))) fail("CGB-CONFLICT");
    const retained = reservations(r.dir);
    if (!retained.length) fail("CGB-BUDGET", "This batch holds no admitted round yet, so there is no parent for a correction. Admit the full review of the batch first.");
    const prior = retained.at(-1);
    const parent = consumedParent(c, prior, input.parent);
    // D199: a PASS ends the batch only for the same candidate; real commits after it continue as a diff round.
    if (parent.receipt.reviewPass && s.range.commit === parent.packet.candidate.commit) fail("CGB-PASS-STOPS");
    // Delivery owner ends at integration; one fresh fix owner carries this same batch.
    if (s.target.kind !== "authored-delivery" && s.target.kind !== "orchestrator-attested-delivery") fail("CGB-CORRECTION-OWNER");
    if (prior.ordinal === 1) {
      if (s.target.taskId === r.value.originTargets[0].taskId) fail("CGB-CORRECTION-OWNER");
    } else {
      const previous = member(c, input.batchRef, prior.memberSha256).value;
      if (s.target.taskId !== previous.target.taskId) fail("CGB-CORRECTION-OWNER");
    }
    const delta = deltaSource(input.repoRoot, s, input.correction, parent, prior.ordinal + 1);
    const result = writeMember(c, input.batchRef, { schema: GENERIC_CRITIC_MEMBER_SCHEMA, ...input.batchRef, kind: "correction", logicalWorkIds: s.scope.logicalWorkIds,
      target: s.target, parent: parent.parent, range: s.range, delta });
    if (!eq(s, declarationSource(input.repoRoot, input.correction, true)) || !eq(delta, deltaSource(input.repoRoot, s, input.correction, consumedParent(c, prior, input.parent), prior.ordinal + 1))) fail("CGB-STALE");
    return result;
  });
}
function actualPacket(c, packetId, claimed = false) {
  try {
    // PF-93: a packet claimed before the binding carried an assurance field is read back in its stored pre-assurance form.
    if (claimed) return inspectClaimedCandidatePacket({ controlRoot: c.controlRoot, packetId }, { allowLegacyPreAssurance: true });
    try { return inspectClaimedCandidatePacket({ controlRoot: c.controlRoot, packetId }); }
    catch { return inspectCandidatePacket({ controlRoot: c.controlRoot, packetId }); }
  } catch { fail("CGB-PHYSICAL"); }
}
function admission(c, input, packet) {
  const m = member(c, ref(input.batchRef), input.memberSha256);
  if (m.registration.schema !== GENERIC_CRITIC_BATCH_V2_SCHEMA || !m.registration.declaredScope.reviewUnit) fail("CGB-REVIEW-UNIT-REQUIRED");
  currentReviewUnit(c, m);
  if (!eq(m.value.target, targetForPacket(packet)) || !eq(m.value.range, packet.candidate)) fail("CGB-MEMBER");
  const spec = packet.references.filter(r => r.kind === "spec");
  const originSpec = m.registration.declaredScope.specification.path;
  if (spec.length !== 1 || spec[0].path !== originSpec) fail("CGB-REFERENCE");
  const sourceScope = m.value.kind === "origin" ? m.registration.declaredScope : m.value.delta?.sourceScope;
  if (!exact(sourceScope, ["logicalWorkIds", "specification", "guardrails", "reviewUnit"]) || sourceScope.specification.path !== originSpec
    || !eq(sourceScope.logicalWorkIds, m.registration.declaredScope.logicalWorkIds)) fail("CGB-REFERENCE");
  for (const [kind, references] of [["spec", [sourceScope.specification]], ["guardrail", sourceScope.guardrails]]) {
    for (const r of references) {
      if (!packet.references.some(p => p.kind === kind && p.path === r.path && p.candidateBlobOid === r.blobOid)
        || r.commit !== packet.candidate.commit) fail("CGB-REFERENCE");
    }
  }
  const retained = reservations(m.dir), full = retained[0] ?? null;
  let parent = null, ordinal = 1, mode = "full", code = "CGB-FULL-ADMITTED";
  if (full) {
    parent = consumedParent(c, retained.at(-1));
    if (parent.receipt.reviewPass && m.value.range.commit === parent.packet.candidate.commit) fail("CGB-PASS-STOPS");
    if (m.value.kind !== "correction" || !eq(m.value.parent, parent.parent) || !m.value.delta
      || !eq(m.value.delta.diagnosticBundle, packet.diagnostics)) fail("CGB-DELTA");
    const attempt = admitReviewAttempt(m.value.delta.attempt);
    if (!attempt.ok || attempt.mode !== "delta" || !eq(m.value.delta.attempt.changedPaths, packet.diffPaths)) fail("CGB-DELTA");
    ordinal = retained.at(-1).ordinal + 1;
    if (m.value.delta.attempt.round !== ordinal) fail("CGB-DELTA");
    mode = "delta"; code = "CGB-DELTA-ADMITTED";
  } else if (m.value.kind !== "origin" || m.value.parent !== null || m.value.delta !== null) fail("CGB-MEMBER");
  const subject = { registration: m.registration, member: m.value, full, parent: parent?.parent ?? null, packetDigest: packetDigest(packet) };
  const decision = { status: "admitted", mode, code };
  return { schema: "pipeline.critic-generic-batch-admission.v1", batchRef: input.batchRef, memberSha256: input.memberSha256,
    sourceSha256: sha256Canonical(subject), decisionSha256: sha256Canonical(decision), decision, ordinal, parent: parent?.parent ?? null };
}
function readAdmission(input) {
  shape(input, ["controlRoot", "packetId", "batchRef", "memberSha256"]);
  const c = readContext(input.controlRoot); unlocked(c);
  const before = admission(c, input, actualPacket(c, input.packetId).packet);
  const after = admission(c, input, actualPacket(c, input.packetId).packet); unlocked(c);
  if (!eq(before, after)) fail("CGB-STALE");
  return before;
}
function retainedReservation(c, input, observed) {
  const m = member(c, ref(input.batchRef), input.memberSha256);
  if (m.registration.schema === GENERIC_CRITIC_BATCH_V2_SCHEMA) currentReviewUnit(c, m);
  const retained = reservations(m.dir);
  for (const r of retained) {
    const mode = r.mode;
    if (r.packetId !== input.packetId) continue;
    if (r.batchId !== input.batchRef.batchId || r.registrationSha256 !== input.batchRef.registrationSha256
      || r.memberSha256 !== input.memberSha256 || r.preflightSha256 !== input.preflightSha256
      || r.packetDigest !== packetDigest(observed.packet) || r.claimSha256 !== packetDigest(observed.claim)
      || !eq(r.candidate, observed.packet.candidate) || !eq(r.range, observed.packet.candidate)) fail("CGB-RESERVATION");
    const full = mode === "delta" ? reservationAt(m.dir, "full") : null;
    const parent = mode === "delta" && full ? consumedParent(c, retained[r.ordinal - 2]) : null;
    const subject = { registration: m.registration, member: m.value, full, parent: parent?.parent ?? null, packetDigest: packetDigest(observed.packet) };
    const decision = { status: "admitted", mode, code: mode === "full" ? "CGB-FULL-ADMITTED" : "CGB-DELTA-ADMITTED" };
    if ((mode === "full" ? m.value.kind !== "origin" : m.value.kind !== "correction" || parent === null)
      || r.sourceSha256 !== sha256Canonical(subject) || r.decisionSha256 !== sha256Canonical(decision)
      || !eq(r.parent, parent?.parent ?? null)
      || r.deltaEvidenceSha256 !== (m.value.delta === null ? null : sha256Canonical(m.value.delta))) fail("CGB-RESERVATION");
    return { reservation: r, replay: true };
  }
  return null;
}
function currentReviewUnit(c, m) {
  const scope = m.registration.declaredScope;
  const unit = scope.reviewUnit;
  const current = reviewUnitSource(c.repository.repoRoot, {baseCommit:unit.reference.commit, candidateCommit:m.value.range.commit,
    specPath:scope.specification.path, reviewUnitPath:unit.reference.path}, scope.logicalWorkIds);
  if (!eq(unit, current)) fail("CGB-REVIEW-UNIT-BINDING");
}
function readReservedAdmission(input) {
  shape(input, ["controlRoot", "packetId", "batchRef", "memberSha256", "preflightSha256"]);
  const c = readContext(input.controlRoot); unlocked(c);
  const observed = actualPacket(c, input.packetId, true);
  const retained = retainedReservation(c, input, observed);
  if (!retained) fail("CGB-RESERVATION");
  const after = retainedReservation(c, input, actualPacket(c, input.packetId, true)); unlocked(c);
  if (!eq(retained, after)) fail("CGB-STALE");
  return retained;
}
function reserveAdmission(input) {
  shape(input, ["controlRoot", "packetId", "batchRef", "memberSha256", "preflightSha256"]);
  if (!SHA.test(input.preflightSha256)) fail("CGB-SHAPE");
  const c = readContext(input.controlRoot);
  return transaction(c, () => {
    const observed = actualPacket(c, input.packetId, true);
    if (observed.packet.request.sessionBinding?.preflightSha256 !== input.preflightSha256) fail("CGB-RESERVATION");
    const retained = retainedReservation(c, input, observed);
    if (retained) return retained;
    const a = admission(c, input, observed.packet);
    const m = member(c, input.batchRef, input.memberSha256);
    const r = { schema: GENERIC_CRITIC_RESERVATION_SCHEMA, ...input.batchRef, ordinal: a.ordinal, mode: a.decision.mode,
      packetId: input.packetId, packetDigest: packetDigest(observed.packet), claimSha256: packetDigest(observed.claim),
      preflightSha256: input.preflightSha256, memberSha256: input.memberSha256, parent: a.parent,
      candidate: observed.packet.candidate, range: observed.packet.candidate,
      deltaEvidenceSha256: m.value.delta === null ? null : sha256Canonical(m.value.delta), sourceSha256: a.sourceSha256, decisionSha256: a.decisionSha256 };
    durable(join(m.dir, reservationFile(r.mode, r.ordinal)), r);
    const after = actualPacket(c, input.packetId, true);
    if (!eq(observed, after)) fail("CGB-STALE");
    return { reservation: r, replay: false };
  });
}
// D60 c3: a retained, complete registration whose logical/origins index entries were lost is re-bound to the same batch.
// publishIndex refuses (CGB-CONFLICT) when another batch already owns an entry, so this never steals a review unit.
function republishIndex(input) {
  shape(input, ["controlRoot", "batchRef"]);
  const c = readContext(input.controlRoot);
  return transaction(c, () => {
    const batchRef = ref(input.batchRef);
    const p = join(c.root, batchRef.batchId);
    directory(p);
    const value = stableJson(join(p, "registration.json"));
    shape(value, REGISTRATION);
    const { registrationSha256, ...subject } = value;
    if (![GENERIC_CRITIC_BATCH_SCHEMA, GENERIC_CRITIC_BATCH_V2_SCHEMA].includes(value.schema) || !eq(batchRef, { batchId: value.batchId, registrationSha256 })
      || sha256Canonical(subject) !== registrationSha256 || value.repositoryFingerprint !== c.fingerprint || value.originTargets.length !== 1) fail("CGB-STALE");
    if (!eq(stableJson(join(p, "registration-complete.json")), { schema: "pipeline.critic-generic-registration-complete.v1", batchRef })) fail("CGB-HELD");
    ensureStore(c);
    for (const identity of logical(value.declaredScope.logicalWorkIds)) publishIndex(c, "logical", identity, batchRef);
    for (const target of value.originTargets) publishIndex(c, "origins", target, batchRef);
    return { batchRef, republished: true };
  });
}
function invoke(action) {
  try { return action(); }
  catch (error) {
    if (error instanceof GenericCriticBatchError) throw error;
    // The returned code stays CGB-PHYSICAL for compatibility; `cause` names the original failure so a
    // foreign error (fs errno, git, JSON) is not mistaken for a physical-layout refusal.
    const refusal = new GenericCriticBatchError("CGB-PHYSICAL");
    refusal.cause = typeof error?.code === "string" ? error.code : typeof error?.name === "string" ? error.name : "unknown";
    throw refusal;
  }
}
export function registerGenericCriticBatch(input) { return invoke(() => registerBatch(input)); }
export function appendGenericCriticBatchCorrection(input) { return invoke(() => appendCorrection(input)); }
export function readGenericCriticBatchAdmission(input) { return invoke(() => readAdmission(input)); }
export function republishGenericCriticBatchIndex(input) { return invoke(() => republishIndex(input)); }
export function reserveGenericCriticBatchAdmission(input) { return invoke(() => reserveAdmission(input)); }
export function readReservedGenericCriticBatchAdmission(input) { return invoke(() => readReservedAdmission(input)); }
/** Diagnose a held transaction without treating a partial publication as a disposable lock. */
export function inspectGenericCriticBatchRecovery({ controlRoot }) {
  return invoke(() => {
    const c = readContext(controlRoot);
    const lock = join(c.root, "transaction.lock");
    if (!existsSync(lock)) fail("CGB-RECOVERY-NOT-HELD");
    const held = directory(lock);
    const names = readdirSync(c.root).sort(compare);
    const lockNames = readdirSync(lock).sort(compare);
    if (names.length > 4096 || lockNames.length > 4096) fail("CGB-BOUND");
    if (!eq(stableJson(join(c.root, "repository.json")), c.repository)) fail("CGB-CONTROL");
    let emptyStore = eq(names, ["logical", "origins", "repository.json", "transaction.lock"]) && (lockNames.length === 0 || eq(lockNames, [LOCK_OWNER_FILE]));
    const indexes = {};
    for (const name of ["logical", "origins"]) {
      if (!existsSync(join(c.root, name))) { emptyStore = false; indexes[name] = null; continue; }
      directory(join(c.root, name));
      indexes[name] = readdirSync(join(c.root, name)).sort(compare);
      if (indexes[name].length > 4096) fail("CGB-BOUND");
      if (indexes[name].length !== 0) emptyStore = false;
    }
    const snapshot = { repositoryFingerprint: c.fingerprint, root: [directory(c.root).dev, directory(c.root).ino], lock: [held.dev, held.ino, String(held.ctimeMs)], names, lockNames, indexes, ownerSha256: readLockOwner(lock).sha };
    return Object.freeze({ schema: "pipeline.critic-generic-batch-recovery.v1", status: emptyStore ? "empty-store-held" : "partial-held", digestSha256: sha256Canonical(snapshot) });
  });
}
/**
 * Release an abandoned lock of an otherwise empty store. A digest binds inspection; liveness is judged
 * separately at release time from the owner record the transaction itself wrote, and only positive proof
 * that the owner is gone on this same host releases anything.
 */
export function recoverGenericCriticBatchEmptyStore({ controlRoot, digestSha256 }) {
  return invoke(() => {
    if (!SHA.test(digestSha256)) fail("CGB-RECOVERY-SHAPE");
    const observed = inspectGenericCriticBatchRecovery({ controlRoot });
    if (observed.digestSha256 !== digestSha256) fail("CGB-RECOVERY-STALE");
    if (observed.status !== "empty-store-held") fail("CGB-RECOVERY-PARTIAL");
    const c = readContext(controlRoot);
    const lock = join(c.root, "transaction.lock");
    const held = directory(lock);
    const { record } = readLockOwner(lock);
    if (record === null) fail("CGB-RECOVERY-OWNER-UNPROVEN");
    const verdict = judgeLockOwner(record);
    if (verdict === "foreign") fail("CGB-RECOVERY-OWNER-FOREIGN");
    if (verdict === "live") fail("CGB-RECOVERY-OWNER-LIVE");
    if (verdict !== "gone") fail("CGB-RECOVERY-OWNER-UNPROVEN");
    // Release by atomic rename out of the lock name, then re-check the identity of what was moved.
    const tomb = join(c.root, `.recovered-${randomBytes(8).toString("hex")}`);
    renameSync(lock, tomb);
    const moved = directory(tomb);
    if (moved.dev !== held.dev || moved.ino !== held.ino || readLockOwner(tomb).record?.nonce !== record.nonce) {
      try { renameSync(tomb, lock); } catch {}
      fail("CGB-RECOVERY-STALE");
    }
    unlinkSync(join(tomb, LOCK_OWNER_FILE));
    rmdirSync(tomb);
    return Object.freeze({ schema: "pipeline.critic-generic-batch-recovery.v1", status: "released", digestSha256 });
  });
}
/** Shared source-bound declaration reader; presence/bindings do not attest semantic coherence. */
export function readCriticReviewUnit(input) {
  return invoke(() => {
    const baseKeys = ["repoRoot", "baseCommit", "candidateCommit", "specPath", "logicalWorkIds", "reviewUnitPath"];
    shape(input, Object.hasOwn(input ?? {}, "declarationCommit") ? [...baseKeys, "declarationCommit"] : baseKeys);
    if (!OID.test(input.baseCommit) || !OID.test(input.candidateCommit)) fail("CGB-SHAPE");
    return reviewUnitSource(input.repoRoot, input, logical(input.logicalWorkIds));
  });
}
// PF-94: the repair text of a refused feature-course ownership names both takeover verbs.
const TAKEOVER_DETAIL = "Retire the old batch with the session-critic-finalizer verbs inspect-course-takeover then supersede-course-takeover (nothing is deleted). The review unit's logical work ids are owned by a batch that is not this feature course. If that batch is fully consumed or fully released and the feature course has no registered history, inspect it with the session-critic-finalizer inspect-course-takeover verb (--root <repo> --request <file> with schema pipeline.session-critic-course-takeover-inspect-request.v1 and featureId), then retire its index entries with the supersede-course-takeover verb (--root <repo> --request <file> with schema pipeline.session-critic-course-takeover-supersede-request.v1, featureId, the inspected digestSha256 and a short reason). Nothing is deleted. The batch may belong to an earlier course key of this feature; the takeover verbs retire it when it is fully consumed or fully released and the feature has no registered lineage.";
const TAKEOVER_REPAIR = {
  "CGB-TAKEOVER-NONE": "No batch owns these work ids; there is nothing to take over.",
  "CGB-TAKEOVER-PARTIAL": "Only part of the work ids (or a differently scoped batch) is owned; a takeover never splits a batch. Repair the batch scope first.",
  "CGB-TAKEOVER-COURSE": "The owner is this very feature course (same course key) and it has no unregistered round to retire; its registered lineage cannot be reset. Continue the course in delta mode from the last registered round.",
  "CGB-TAKEOVER-HISTORY": "The feature course already has registered history; continue it in delta mode instead of taking over.",
  "CGB-TAKEOVER-OPEN": "The old batch holds a packet that is not consumed, or no packet at all without a released one. Finish that packet, or release it and inspect again: a batch of an earlier course whose packets were all released can be retired. To release an expired or abandoned packet: node ${PIPELINE_PLUGIN_ROOT}/scripts/session-critic-finalizer.mjs release --root <root> --request <file> with a request of schema pipeline.session-critic-release-request.v1 carrying packetId and reason.",
};
// CGR-02: a stale round must be replaceable without first running it to its end. For every packet the old batch still holds unconsumed (and that release accepts:
// prepared or claimed) the refusal hands over the release as a ready, exact action: the request file, its body, the command, and what it costs.
const RELEASE_COST = "Cost: that packet reviewed nothing the course keeps; its reservation is freed and the packet is parked, nothing is deleted.";
function releaseActionsOf(c, packetIds) {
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
function releaseActionsText(actions) {
  return actions.length === 0 ? "" : ` Open packets of that batch, release each (write the request body to its request file, then run the command): ${actions.map(a => `packet ${a.packetId} (${a.phase}): body ${JSON.stringify(a.request)} in ${a.requestFile}; ${a.command}. ${a.cost}`).join(" ")}`;
}
function ownerReleaseActions(c, batchRefs) {
  try {
    const ids = [];
    for (const batchRef of new Map(batchRefs.map(b => [canonicalJson(b), b])).values()) {
      for (const row of reservations(registration(c, ref(batchRef)).dir)) if (!packetConsumed(c, row.packetId)) ids.push(row.packetId);
    }
    return releaseActionsOf(c, [...new Set(ids)]);
  } catch { return []; }
}
function featureOwnership(c, courseKey, work) {
  const hits = work.map(id => indexPath(c, "logical", id)).filter(p => existsSync(p)).map(p => stableJson(p));
  const origin=indexPath(c,"origins",{kind:"feature-course",courseKey});
  if (!hits.length) { if(existsSync(origin))fail("CGB-CONFLICT");return null; }
  const batchRef = ref(hits[0].batchRef);
  const conflict = () => { const actions = ownerReleaseActions(c, hits.map(h => h.batchRef)); fail("CGB-CONFLICT", TAKEOVER_DETAIL + releaseActionsText(actions), actions.length > 0 ? actions : null); };
  if (hits.length !== work.length || !hits.every(h => eq(h.batchRef, batchRef))) conflict();
  const registered = registration(c, batchRef);
  if (registered.value.schema !== GENERIC_CRITIC_BATCH_V2_SCHEMA
    || !eq(registered.value.declaredScope.logicalWorkIds, work)
    || !eq(registered.value.originTargets, [{kind:"feature-course",courseKey}])) conflict();
  return { ...registered, batchRef };
}
// PF-95: every origins index entry that belongs to a batch (feature-course origin and the delivery target of each member), read-only.
function originEntriesOf(c, batchRef) {
  const dir = join(c.root, "origins");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith(".json")).sort()
    .map(file => ({ file, value: stableJson(join(dir, file)) }))
    .filter(e => eq(e.value.batchRef, batchRef))
    .map(e => ({ kind: e.value.identity.kind, file: e.file }));
}
function packetConsumed(c, packetId) {
  try { readConsumedSessionAdmission({ controlRoot: c.controlRoot, packetId }); return true; } catch { return false; }
}
function takeoverState(c, courseKey, work, courseHistoryRegistered, registeredRounds = null) {
  const hits = work.map(id => ({ id, p: indexPath(c, "logical", id) })).filter(h => existsSync(h.p)).map(h => ({ id: h.id, value: stableJson(h.p) }));
  const facts = { courseKey, logicalWorkIds: work, ownedWorkIds: hits.map(h => h.id), batchRef: null, registrationSchema: null, originKind: null,
    originTargets: null, originEntries: [], packetIds: [], openPacketIds: [], releasedPacketIds: [], allPacketsConsumed: false, courseHistoryRegistered: courseHistoryRegistered === true,
    registeredRounds, scope: "batch", tailOrdinals: [] };
  const done = refusalCode => ({ facts, refusalCode });
  if (!hits.length) return done("CGB-TAKEOVER-NONE");
  const batchRef = ref(hits[0].value.batchRef);
  facts.batchRef = batchRef;
  facts.originEntries = originEntriesOf(c, batchRef);
  if (hits.length !== work.length || !hits.every(h => eq(h.value.batchRef, batchRef))) return done("CGB-TAKEOVER-PARTIAL");
  const r = registration(c, batchRef);
  facts.registrationSchema = r.value.schema; facts.originTargets = r.value.originTargets; facts.originKind = r.value.originTargets[0].kind;
  if (!eq(r.value.declaredScope.logicalWorkIds, work)) return done("CGB-TAKEOVER-PARTIAL");
  const rows = reservations(r.dir);
  facts.packetIds = rows.map(x => x.packetId);
  facts.allPacketsConsumed = rows.length > 0 && rows.every(x => packetConsumed(c, x.packetId));
  facts.openPacketIds = rows.filter(x => !packetConsumed(c, x.packetId)).map(x => x.packetId);
  // A packet release renames its reservation to released-<packetId>-<name>; those packets reviewed nothing the course keeps.
  facts.releasedPacketIds = [...new Set(readdirSync(r.dir).map(name => /^released-([a-f0-9]{32})-.+-admission\.json$/u.exec(name)?.[1]).filter(Boolean))].sort();
  if (facts.originKind === "feature-course" && facts.originTargets[0].courseKey === courseKey) {
    // Same course key: only the rounds above the registered lineage (the unregistrable tail) may be retired; without the count, nothing is.
    if (registeredRounds === null) return done("CGB-TAKEOVER-COURSE");
    const tail = rows.filter(x => x.ordinal > registeredRounds);
    if (tail.length === 0) return done("CGB-TAKEOVER-COURSE");
    if (!tail.every(x => packetConsumed(c, x.packetId))) return done("CGB-TAKEOVER-OPEN");
    facts.scope = "round"; facts.tailOrdinals = tail.map(x => x.ordinal);
    return done(null);
  }
  if (facts.courseHistoryRegistered) return done("CGB-TAKEOVER-HISTORY");
  // The course key follows the first candidate, so a corrected candidate after a released round is a new course: the old batch has no live packet and nothing to lose.
  if (facts.originKind === "feature-course" && rows.length === 0 && facts.releasedPacketIds.length > 0) return done(null);
  if (!facts.allPacketsConsumed) return done("CGB-TAKEOVER-OPEN");
  return done(null);
}
const TAKEOVER_KEYS = ["repoRoot", "controlRoot", "courseKey", "logicalWorkIds", "courseHistoryRegistered"];
// registeredRounds is optional (absent: the same course key is never retired, as before); when given it is a non-negative integer that agrees with courseHistoryRegistered.
function takeoverRounds(input, extraKeys = []) {
  const withRounds = Object.hasOwn(input ?? {}, "registeredRounds");
  shape(input, [...TAKEOVER_KEYS, ...extraKeys, ...(withRounds ? ["registeredRounds"] : [])]);
  if (!SHA.test(input.courseKey) || typeof input.courseHistoryRegistered !== "boolean") fail("CGB-SHAPE");
  if (!withRounds) return null;
  if (!Number.isInteger(input.registeredRounds) || input.registeredRounds < 0 || input.courseHistoryRegistered !== (input.registeredRounds > 0)) fail("CGB-SHAPE");
  return input.registeredRounds;
}
/** PF-94: read-only account of who owns a feature review unit's work ids and whether a takeover is admissible. */
export function inspectFeatureCourseTakeover(input) {
  return invoke(() => {
    const rounds = takeoverRounds(input);
    const work = logical(input.logicalWorkIds);
    const c = context(input.repoRoot, input.controlRoot); unlocked(c);
    const first = takeoverState(c, input.courseKey, work, input.courseHistoryRegistered, rounds);
    const second = takeoverState(c, input.courseKey, work, input.courseHistoryRegistered, rounds); unlocked(c);
    if (!eq(first, second)) fail("CGB-STALE");
    // CGR-02: the same ready release for each open packet that the refusal of a newer candidate hands over (read-only: nothing is released here).
    const releaseActions = releaseActionsOf(c, first.facts.openPacketIds);
    return Object.freeze({ schema: "pipeline.critic-feature-course-takeover-inspection.v1", ...first.facts, refusalCode: first.refusalCode,
      repair: first.refusalCode === null ? null : TAKEOVER_REPAIR[first.refusalCode] + (first.refusalCode === "CGB-TAKEOVER-OPEN" ? releaseActionsText(releaseActions) : ""),
      releaseActions, digestSha256: sha256Canonical(first) });
  });
}
/** PF-94: audited, append-only retirement of the old batch's index entries; nothing is deleted. */
export function supersedeFeatureCourseTakeover(input) {
  return invoke(() => {
    const rounds = takeoverRounds(input, ["digestSha256", "reason"]);
    if (!SHA.test(input.digestSha256)) fail("CGB-SHAPE");
    if (typeof input.reason !== "string" || input.reason.trim().length === 0 || input.reason.length > 256 || /[\\/\u0000-\u001f]/u.test(input.reason)) fail("CGB-TAKEOVER-REASON");
    const work = logical(input.logicalWorkIds);
    const c = context(input.repoRoot, input.controlRoot);
    return transaction(c, () => {
      const dir = join(c.root, "superseded", input.digestSha256);
      const auditPath = join(dir, "audit.json"), completePath = join(dir, "complete.json");
      let audit;
      const replay = existsSync(auditPath);
      if (replay) {
        // Replay or resume of the very same takeover: the audit record was written first, so finish what it names.
        audit = stableJson(auditPath);
        if (audit.digestSha256 !== input.digestSha256 || audit.courseKey !== input.courseKey || !eq(audit.logicalWorkIds, work)) fail("CGB-TAKEOVER-STALE");
      } else {
        const state = takeoverState(c, input.courseKey, work, input.courseHistoryRegistered, rounds);
        if (sha256Canonical(state) !== input.digestSha256) fail("CGB-TAKEOVER-STALE");
        if (state.refusalCode !== null) fail(state.refusalCode, TAKEOVER_REPAIR[state.refusalCode]);
        createDirectory(join(c.root, "superseded")); createDirectory(dir);
        if (state.facts.scope === "round") {
          // Only the unregistrable tail rounds move: their reservation files and the member files those reservations name. Registration, indexes and lower rounds stay.
          const regDir = join(c.root, state.facts.batchRef.batchId);
          const tail = reservations(regDir).filter(x => state.facts.tailOrdinals.includes(x.ordinal));
          const roundMoves = tail.flatMap(x => [{ from: reservationFile(x.mode, x.ordinal), to: reservationFile(x.mode, x.ordinal) },
            { from: `members/${x.memberSha256}.json`, to: `members/${x.memberSha256}.json` },
            { from: `members/${x.memberSha256}.complete.json`, to: `members/${x.memberSha256}.complete.json` }]);
          audit = { schema: "pipeline.critic-feature-course-takeover-audit.v1", digestSha256: input.digestSha256, courseKey: input.courseKey, reason: input.reason,
            batchRef: state.facts.batchRef, registrationSchema: state.facts.registrationSchema, originKind: state.facts.originKind, logicalWorkIds: work, moves: [],
            scope: "round", tailOrdinals: state.facts.tailOrdinals, roundMoves, at: new Date().toISOString() };
          durable(auditPath, audit);
        } else {
        const moves = [...work.map(id => ({ kind: "logical", file: `${sha256Canonical(id)}.json` })), ...state.facts.originEntries.map(e => ({ kind: "origins", file: e.file }))];
        audit = { schema: "pipeline.critic-feature-course-takeover-audit.v1", digestSha256: input.digestSha256, courseKey: input.courseKey, reason: input.reason,
          batchRef: state.facts.batchRef, registrationSchema: state.facts.registrationSchema, originKind: state.facts.originKind, logicalWorkIds: work, moves,
          at: new Date().toISOString() };
        durable(auditPath, audit);
        }
      }
      if (audit.scope === "round") {
        // The audit was written first; finish what it names. Registration, indexes and rounds at or below the registered lineage are never touched.
        createDirectory(join(dir, "rounds")); createDirectory(join(dir, "rounds", "members"));
        const batchDir = join(c.root, audit.batchRef.batchId);
        for (const m of audit.roundMoves) {
          if (m.from !== m.to || !/^(?:(?:full|delta)(?:-[0-9]+)?-admission\.json|members\/[a-f0-9]{64}(?:\.complete)?\.json)$/u.test(m.from)) fail("CGB-TAKEOVER-STALE");
          const from = join(batchDir, m.from);
          if (existsSync(from)) renameSync(from, join(dir, "rounds", m.to));
        }
      } else {
      for (const kind of ["logical", "origins"]) createDirectory(join(dir, kind));
      // PF-95: a takeover audited before the origins fix names too few moves; on replay also retire every origins entry still owned by the old batch.
      const leftover = replay ? originEntriesOf(c, audit.batchRef).map(e => ({ kind: "origins", file: e.file })) : [];
      for (const m of [...audit.moves, ...leftover]) {
        const from = join(c.root, m.kind, m.file);
        if (existsSync(from)) renameSync(from, join(dir, m.kind, m.file));
      }
      }
      if (!existsSync(completePath)) durable(completePath, { schema: "pipeline.critic-feature-course-takeover-complete.v1", digestSha256: input.digestSha256 });
      return Object.freeze({ schema: "pipeline.critic-feature-course-takeover-result.v1", status: "superseded", replay, digestSha256: input.digestSha256, batchRef: audit.batchRef });
    });
  });
}
/** Read-only shared work-identity check; absence grants no packet or child authority. */
export function assertFeatureCriticReviewUnitOwnership(input) {
  return invoke(() => {
    shape(input, ["repoRoot", "courseKey", "logicalWorkIds"]);
    if (!SHA.test(input.courseKey)) fail("CGB-SHAPE");
    const work = logical(input.logicalWorkIds);
    const repo = discoverRepository(realpathSync(input.repoRoot));
    const controlRoot = join(realpathSync(repo.commonDir), "agent-pipeline", "critic-packets");
    if (!existsSync(join(controlRoot, "generic-batches"))) return { claimed:false };
    const c = context(input.repoRoot, controlRoot);
    const boundary = () => activeTransaction?.root === c.root ? assertNamespace(c) : unlocked(c);
    boundary();
    const owned = featureOwnership(c, input.courseKey, work); boundary();
    return { claimed:owned !== null, batchRef:owned?.batchRef ?? null };
  });
}
/** Actual claimed feature packets reserve the same logical/origin namespace and round slots. */
export function reserveFeatureCriticReviewUnitOwnership(input) {
  return invoke(() => {
    shape(input, ["repoRoot", "controlRoot", "packetId", "preflightSha256", "courseInput", "sourceSha256", "decisionSha256"]);
    if (![input.preflightSha256,input.sourceSha256,input.decisionSha256].every(x => SHA.test(x))) fail("CGB-SHAPE");
    const projection = readCriticCourseAdmission(input.courseInput);
    const {decision,...subject} = projection;
    if (projection.decision?.status !== "admitted" || sha256Canonical(subject) !== input.sourceSha256
      || sha256Canonical(decision) !== input.decisionSha256 || realpathSync(input.courseInput.repoRoot) !== realpathSync(input.repoRoot)) fail("CGB-FEATURE-COURSE");
    const identity = projection.courseIdentity, unitRef = projection.source.reviewUnit;
    // C30F-G4B: the admission resolved the commit that introduced the review unit (`unitRef.commit`, the genesis base itself when it already lists the unit). A unit introduced after the base,
    // like the whole feature package of the successor of a discarded feature, does not exist at the base: declare it from its introducing commit.
    const declarationCommit = unitRef.commit, declaredLater = declarationCommit !== identity.genesisCandidate.base;
    const declared = JSON.parse(git(input.repoRoot, ["show", `${declarationCommit}:${normalizePacketPath(unitRef.path)}`]));
    const work = logical(declared.logicalWorkIds);
    const unit = readCriticReviewUnit({repoRoot:input.repoRoot,baseCommit:identity.genesisCandidate.base,candidateCommit:input.courseInput.candidateCommit,
      specPath:unitRef.specPath,logicalWorkIds:work,reviewUnitPath:unitRef.path,...(declaredLater?{declarationCommit}:{})});
    if (unit.reference.sha256 !== unitRef.sha256) fail("CGB-REVIEW-UNIT-BINDING");
    const c = context(input.repoRoot,input.controlRoot,true);
    return transaction(c, () => {
      const observed = actualPacket(c,input.packetId,true), packet = observed.packet;
      // D204: the effective full round (RE-DELTA-FALLBACK-FULL) reviews genesis base .. candidate while the course source keeps the correction range.
      const rangeMatches = projection.decision.code === "RE-DELTA-FALLBACK-FULL"
        ? packet.candidate.base === identity.genesisCandidate.base && packet.candidate.commit === projection.source.candidate.commit && packet.candidate.tree === projection.source.candidate.tree
        : eq(packet.candidate, projection.source.candidate);
      if (packet.request.sessionBinding?.preflightSha256 !== input.preflightSha256 || !rangeMatches
        || !packet.references.some(r => r.kind === "spec" && r.path === unitRef.specPath)) fail("CGB-FEATURE-COURSE");
      const courseKey = identity.courseKey, target = {kind:"feature-course",courseKey};
      let owned = featureOwnership(c,courseKey,work);
      const deliveryIndex=indexPath(c,"origins",targetForPacket(packet));
      if(existsSync(deliveryIndex)){
        const entry=stableJson(deliveryIndex);
        if(!owned || !eq(entry.batchRef,owned.batchRef))fail("CGB-CONFLICT",`Retire the old batch with the session-critic-finalizer verbs inspect-course-takeover then supersede-course-takeover (nothing is deleted). The delivery target of this packet is already indexed under another batch (batch ${entry.batchRef?.batchId}, origin kind ${entry.identity?.kind}). If that batch is fully consumed or fully released and belongs to an earlier course of this feature, retire it with the session-critic-finalizer inspect-course-takeover and supersede-course-takeover verbs; nothing is deleted.`);
      }
      if (!owned) {
        if (projection.budgets.reviewRound !== 1) fail("CGB-REGISTRATION-REQUIRED");
        const declaredScope={logicalWorkIds:work,specification:reference(input.repoRoot,packet.candidate.commit,unitRef.specPath),
          guardrails:packet.references.filter(r=>r.kind==="guardrail").map(r=>reference(input.repoRoot,packet.candidate.commit,r.path,"guardrail")),reviewUnit:unit};
        ensureStore(c);
        const batchId=randomBytes(16).toString("hex");
        const value={schema:GENERIC_CRITIC_BATCH_V2_SCHEMA,batchId,repositoryFingerprint:c.fingerprint,declaredScope,originTargets:[target]};
        const batchRef={batchId,registrationSha256:sha256Canonical(value)};
        createDirectory(join(c.root,batchId));createDirectory(join(c.root,batchId,"members"));
        durable(join(c.root,batchId,"registration.json"),{...value,registrationSha256:batchRef.registrationSha256});
        for(const id of work)publishIndex(c,"logical",id,batchRef);
        publishIndex(c,"origins",target,batchRef);
        durable(join(c.root,batchId,"registration-complete.json"),{schema:"pipeline.critic-generic-registration-complete.v1",batchRef});
        owned={dir:join(c.root,batchId),value,batchRef};
      } else if (!eq(owned.value.declaredScope.reviewUnit,unit)) fail("CGB-CONFLICT");
      const ordinal=projection.budgets.reviewRound,mode=projection.decision.mode;
      const prior=reservations(owned.dir);
      const retained=reservationAt(owned.dir,mode,ordinal);
      if(retained) {
        if(retained.packetId!==input.packetId || retained.packetDigest!==packetDigest(packet)
          || retained.claimSha256!==packetDigest(observed.claim) || retained.preflightSha256!==input.preflightSha256
          || retained.sourceSha256!==input.sourceSha256 || retained.decisionSha256!==input.decisionSha256)fail("CGB-BUDGET",`Round ${ordinal} of this batch is already reserved for packet ${retained.packetId}, and this request carries a different packet, claim, preflight, source or decision digest. A new commit (for example an evidence commit) changes those digests; resume the reserved packet, or finish it before asking for the same round again. If the reserved round can no longer be finished (its lineage cannot be registered because a commit follows the round candidate), retire it with the session-critic-finalizer verbs inspect-course-takeover then supersede-course-takeover (they retire only the rounds above the registered lineage; nothing is deleted) and ask for the round again. If the reserved packet expired (CPP-EXPIRED) or was claimed by an abandoned attempt, release it with the session-critic-finalizer verb release (request schema pipeline.session-critic-release-request.v1 with packetId and reason) and ask for the round again.`);
        return {reservation:retained,replay:true};
      }
      if(prior.length!==ordinal-1 || ordinal>MAX_BATCH_DELTA_ORDINAL)fail("CGB-BUDGET",`The course asks for round ${ordinal}, but this batch holds ${prior.length} admitted round(s) and needs ${ordinal-1} before round ${ordinal}. An earlier round was reviewed outside this batch or its reservation is missing; register the missing round or take the batch over with the session-critic-finalizer verbs. Nothing is deleted.`);
      const parent=prior.length?consumedParent(c,prior.at(-1)):null;
      if(parent?.receipt.reviewPass && packet.candidate.commit===parent.packet.candidate.commit)fail("CGB-PASS-STOPS");
      if(parent && (projection.parent?.packetId!==parent.parent.packetId || projection.parent.receiptSha256!==sha256Canonical(parent.receipt)))fail("CGB-PARENT");
      const member=writeMember(c,owned.batchRef,{schema:GENERIC_CRITIC_MEMBER_SCHEMA,...owned.batchRef,kind:ordinal===1?"origin":"correction",logicalWorkIds:work,
        target:targetForPacket(packet),parent:parent?.parent??null,range:packet.candidate,delta:ordinal===1?null:projection});
      const reservation={schema:GENERIC_CRITIC_RESERVATION_SCHEMA,...owned.batchRef,ordinal,mode,packetId:input.packetId,packetDigest:packetDigest(packet),claimSha256:packetDigest(observed.claim),
        preflightSha256:input.preflightSha256,memberSha256:member.memberSha256,parent:parent?.parent??null,candidate:packet.candidate,range:packet.candidate,
        deltaEvidenceSha256:ordinal===1?null:sha256Canonical(projection),sourceSha256:input.sourceSha256,decisionSha256:input.decisionSha256};
      durable(join(owned.dir,reservationFile(mode,ordinal)),reservation);
      const after=readCriticCourseAdmission(input.courseInput);
      if(!eq(projection,after) || !eq(observed,actualPacket(c,input.packetId,true)))fail("CGB-STALE");
      return {reservation,replay:false};
    });
  });
}
