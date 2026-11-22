// SPDX-License-Identifier: SUL-1.0
// Guard module "governance-event-store-support-2" (layer 1), split out of governance-event-store.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { open, readFile, realpath, lstat } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { canonicalSha256, canonicalizeJson, parseStrictJson, sealGovernanceEvent } from "./governance-event.mjs";
import { discoverRepository } from "./worktree-lifecycle.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { HEADS_SCHEMA, LOCAL_REPOSITORY_BINDING_SCHEMA, LOCAL_REPOSITORY_BINDING_SEGMENTS, SHA256, STREAMS, STREAM_LOCK_SCHEMA, acquireStreamLockGuard, assertIntent, assertMandatoryCaptureNotSkipped, assertNoSymlink, assertNoSymlinkAncestry, assertPhysicalRoot, assertPortablePayload, ensureSafeDirectory, eventIntentDigest, exactKeys, fail, isRecord, isRecoverableDeadLock, loadCapturePolicy, loadRegistry, lstatOrNull, readEvent, receipt, removeLock, removeOrphanedTemporaryEvents, repositoryPath, scanStream, streamFor, writeAtomic } from "./governance-event-store-support-1.mjs";

async function createStreamLock(lock) {
  let handle;
  let created = false;
  try {
    handle = await open(lock, "wx", 0o600);
    created = true;
    await handle.writeFile(`${canonicalizeJson({ schema: STREAM_LOCK_SCHEMA, pid: process.pid })}\n`, "utf8");
    await handle.sync();
    await handle.close();
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    if (created) await removeLock(lock);
    throw error;
  }
}

async function acquireStreamLock(lock) {
  const guard = await acquireStreamLockGuard(lock);
  try {
    try { await createStreamLock(lock); return; }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    // No peer can acquire or replace `.lock` while this advisory guard is
    // held.  A live owner therefore fails closed; only an observed-dead owner
    // is reclaimed, and its pathname cannot be stolen between check/unlink.
    if (!(await isRecoverableDeadLock(lock))) fail("GES-LOCKED", "The stream is already being written.");
    await removeLock(lock);
    await createStreamLock(lock);
  } finally { await guard.release(); }
}

export async function withExclusiveStreamLock(streamRoot, operation) {
  const lock = path.join(streamRoot, ".lock");
  await acquireStreamLock(lock);
  try {
    await removeOrphanedTemporaryEvents(streamRoot);
    return await operation();
  } finally { await removeLock(lock); }
}

function checkpointMatches(event, checkpoint) {
  return checkpoint && exactKeys(checkpoint, ["repositoryFingerprint", "streamId", "sequence", "eventDigest", "candidateCommit", "candidateTree"])
    && event.repositoryFingerprint === checkpoint.repositoryFingerprint && event.streamId === checkpoint.streamId
    && event.sequence === checkpoint.sequence && event.eventDigest === checkpoint.eventDigest
    && isRecord(event.candidate) && event.candidate.commit === checkpoint.candidateCommit && event.candidate.tree === checkpoint.candidateTree;
}

export async function writeHeads(root, registry, streamId, events) {
  const headsPath = repositoryPath(root, `${registry.storageRoot}/heads.json`);
  const current = await lstatOrNull(headsPath);
  if (current) await assertNoSymlink(headsPath, { directory: false });
  const head = events.at(-1) ?? null;
  const projection = {
    schema: HEADS_SCHEMA,
    repositoryFingerprint: registry.repositoryFingerprint,
    streams: Object.fromEntries(registry.streams.map((stream) => [stream.streamId, stream.streamId === streamId ? {
      sequence: head?.sequence ?? 0,
      eventDigest: head?.eventDigest ?? null,
    } : { sequence: 0, eventDigest: null }])),
  };
  // Preserve other stream heads only after strict parsing. They remain hints,
  // but carrying valid hints avoids needless projection loss.
  if (current) {
    try {
      const previous = parseStrictJson(await readFile(headsPath));
      if (previous?.schema === HEADS_SCHEMA && previous.repositoryFingerprint === registry.repositoryFingerprint && isRecord(previous.streams)) {
        for (const stream of registry.streams) if (stream.streamId !== streamId && isRecord(previous.streams[stream.streamId])) projection.streams[stream.streamId] = previous.streams[stream.streamId];
      }
    } catch { /* A corrupt projection is replaceable and intentionally rebuilt. */ }
  }
  await writeAtomic(headsPath, `${canonicalizeJson(projection)}\n`);
}

export function assertRecoveryReceipt(value, recovery, streamId, checkpoint) {
  if (!exactKeys(value, ["schema", "idempotencyKey", "streamId", "checkpoint", "preimageDigest", "postimageDigest", "outcome"])
    || value.schema !== "pipeline.governance-event-recovery-receipt.v1" || value.idempotencyKey !== recovery.idempotencyKey
    || value.streamId !== streamId || canonicalizeJson(value.checkpoint) !== canonicalizeJson(checkpoint)
    || value.preimageDigest !== recovery.expectedHeadsDigest || value.postimageDigest !== recovery.requestedPostimageDigest
    || value.outcome !== "recovered") fail("GES-IDEMPOTENCY-CONFLICT", "Recovery idempotency key identifies a conflicting receipt.");
  return value;
}

/** Read and validate the closed portable stream registry. */
export async function loadGovernanceEventRegistry({ repositoryRoot, registryPath } = {}) {
  const { root } = await assertPhysicalRoot(repositoryRoot);
  return (await loadRegistry(root, registryPath)).registry;
}

/**
 * NVA-REPOID-2: the single caller-facing accessor for "what identity is this
 * checkout bound to" -- the question every other export above requires an
 * answer to before it can accept a caller-supplied `repositoryFingerprint`
 * (GES-CROSS-REPOSITORY otherwise). Bind-on-first-use: calling this against a
 * fresh checkout mints and persists the identity exactly as every other
 * physical-root export already does via `assertPhysicalRoot` -- this is not a
 * second code path or a second read of the binding file, only a narrower
 * return shape. A caller must read the identity here rather than recompute it
 * (`derivePoGateRepositoryFingerprint` answers a different, path-derived
 * question and is no longer this store's identity source, AK14-direction.md).
 */
export async function readLocalRepositoryFingerprint({ repositoryRoot } = {}) {
  const { fingerprint } = await assertPhysicalRoot(repositoryRoot);
  return fingerprint;
}

/** Observe only an existing v2 checkout identity. Never mints or migrates.
 * Missing/v1 state is unavailable to read-only admission callers; provision it
 * through the existing sanctioned writer separately. The physical observation
 * is bounded and rechecked, not a repository-wide atomic snapshot.
 */
export async function readExistingLocalRepositoryFingerprint({ repositoryRoot } = {}) {
  const unavailable = () => fail("GES-EXISTING-REPOSITORY-BINDING", "A physical existing v2 repository binding is required.");
  let descriptor;
  try {
    if (typeof repositoryRoot !== "string" || !path.isAbsolute(repositoryRoot)
      || path.resolve(repositoryRoot) !== repositoryRoot || await realpath(repositoryRoot) !== repositoryRoot) unavailable();
    const repository = discoverRepository(repositoryRoot);
    const target = path.join(repository.commonDir, ...LOCAL_REPOSITORY_BINDING_SEGMENTS);
    await assertNoSymlinkAncestry(target);
    const before = await lstat(target, { bigint: true });
    // Where the host reports no POSIX mode bits (win32 reports a writable file as 0o666), `(mode & 0o022n)` cannot hold
    // whatever the DACL says: there the owner/DACL assessment below replaces only that clause, and every other predicate
    // (type, link count, size, uid where it exists) and every `same(...)` stability comparison applies unchanged.
    const win32 = process.platform === "win32";
    const validFile = value => value.isFile() && !value.isSymbolicLink() && value.nlink === 1n
      && value.size <= 65536n && (win32 || (value.mode & 0o022n) === 0n)
      && (typeof process.getuid !== "function" || value.uid === BigInt(process.getuid()));
    const same = (left, right) => ["dev", "ino", "mode", "uid", "nlink", "size", "mtimeNs", "ctimeNs"]
      .every(key => left[key] === right[key]);
    if (!validFile(before) || await realpath(target) !== target) unavailable();
    // One DACL assessment of the binding file, after the cheap checks and before the descriptor is opened. It adds no
    // window: the descriptor/`lstat` snapshots below are still compared to `before` (ctime moves when a DACL changes).
    if (win32 && assessWindowsPrivatePath(target).status !== "secure") unavailable();
    descriptor = await open(target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    const opened = await descriptor.stat({ bigint: true });
    if (!validFile(opened) || !same(before, opened)) unavailable();
    const storage = Buffer.alloc(65537);
    let count = 0;
    while (count < storage.length) {
      const { bytesRead } = await descriptor.read(storage, count, storage.length - count, null);
      if (bytesRead === 0) break;
      count += bytesRead;
    }
    const afterDescriptor = await descriptor.stat({ bigint: true });
    const after = await lstat(target, { bigint: true });
    if (count > 65536 || BigInt(count) !== opened.size || !same(opened, afterDescriptor)
      || !same(opened, after) || !validFile(after) || await realpath(target) !== target) unavailable();
    await assertNoSymlinkAncestry(target);
    const currentRepository = discoverRepository(repositoryRoot);
    if (currentRepository.commonDir !== repository.commonDir || currentRepository.primaryRoot !== repository.primaryRoot) unavailable();
    const binding = parseStrictJson(storage.subarray(0, count));
    if (!exactKeys(binding, ["schema", "repositoryFingerprint", "legacyAliases", "boundAtEpochMs"])
      || binding.schema !== LOCAL_REPOSITORY_BINDING_SCHEMA || typeof binding.repositoryFingerprint !== "string" || !SHA256.test(binding.repositoryFingerprint)
      || !Array.isArray(binding.legacyAliases) || binding.legacyAliases.length !== new Set(binding.legacyAliases).size
      || binding.legacyAliases.some(value => typeof value !== "string" || !SHA256.test(value) || value === binding.repositoryFingerprint)
      || !Number.isInteger(binding.boundAtEpochMs) || binding.boundAtEpochMs < 0) unavailable();
    return binding.repositoryFingerprint;
  } catch { unavailable(); }
  finally { if (descriptor) { try { await descriptor.close(); } catch { unavailable(); } } }
}

/**
 * Append one event intent. Writer-owned sequence/digests must be omitted from
 * `intent`; the returned receipt exposes only public metadata and checkpoint.
 */
export async function appendPortableGovernanceEvent({ repositoryRoot, registryPath, repositoryFingerprint, intent, assertAppend, captureDecision = "captured" } = {}) {
  const { root, fingerprint, acceptedFingerprints } = await assertPhysicalRoot(repositoryRoot);
  const { registry } = await loadRegistry(root, registryPath);
  if (repositoryFingerprint !== fingerprint) fail("GES-CROSS-REPOSITORY", "The expected repository fingerprint does not match the physical repository.");
  const streamId = intent?.streamId;
  const stream = streamFor(registry, streamId);
  const template = assertIntent(intent, stream, repositoryFingerprint);
  const policy = await loadCapturePolicy(root);
  assertPortablePayload(template, policy);
  assertMandatoryCaptureNotSkipped(template, policy, captureDecision);
  if (captureDecision === "sampled-out") {
    return Object.freeze({
      schema: "pipeline.governance-event-receipt.v1",
      operation: "append",
      outcome: "sampled-out",
      repositoryFingerprint: template.repositoryFingerprint,
      eventId: template.eventId,
      idempotencyKey: template.idempotencyKey,
      requestDigest: canonicalSha256(intent),
      eventDigest: null,
      eventPath: null,
      readbackDigest: null,
      checkpoint: null,
    });
  }
  const streamRoot = await ensureSafeDirectory(root, `${registry.storageRoot}/${stream.relativeRoot}`);
  return withExclusiveStreamLock(streamRoot, async () => {
    const scanned = await scanStream(root, registry, streamId, acceptedFingerprints);
    const existing = scanned.events.find((event) => event.idempotencyKey === template.idempotencyKey);
    if (existing) {
      if (eventIntentDigest(existing) !== canonicalSha256(intent)) fail("GES-IDEMPOTENCY-CONFLICT", "Idempotency replay conflicts with the committed event.");
      return receipt(existing, "idempotent-replay", canonicalSha256(intent));
    }
    // A caller may bind a domain-specific append precondition to this same
    // stream lock.  This is required for one-shot authority dispositions: a
    // separately queried grant must not be consumed twice in a race.
    if (assertAppend !== undefined) {
      if (typeof assertAppend !== "function") fail("GES-APPEND-ASSERTION", "Append assertion must be a function.");
      await assertAppend(Object.freeze(scanned.events.map((event) => Object.freeze({ ...event }))));
    }
    const previous = scanned.events.at(-1) ?? null;
    const event = sealGovernanceEvent({ ...template, sequence: (previous?.sequence ?? 0) + 1, previousEventDigest: previous?.eventDigest ?? null });
    const filename = `${event.sequence}-${event.eventId}.json`;
    const target = repositoryPath(root, `${registry.storageRoot}/${stream.relativeRoot}/${filename}`);
    if (await lstatOrNull(target)) fail("GES-EVENT-COLLISION", "The allocated canonical event path already exists.");
    await writeAtomic(target, `${canonicalizeJson(event)}\n`);
    const readback = await readEvent(target);
    if (readback.eventDigest !== event.eventDigest || readback.previousEventDigest !== event.previousEventDigest) fail("GES-READBACK", "Published event readback differs from the sealed event.");
    await writeHeads(root, registry, streamId, [...scanned.events, readback]);
    return receipt(readback, "appended", canonicalSha256(intent));
  });
}

/** Offline integrity verification. Without an independent checkpoint completeness remains unknown. */
export async function verifyPortableGovernanceStream({ repositoryRoot, registryPath, repositoryFingerprint, streamId, checkpoint } = {}) {
  const { root, fingerprint, acceptedFingerprints } = await assertPhysicalRoot(repositoryRoot);
  const { registry } = await loadRegistry(root, registryPath);
  if (repositoryFingerprint !== fingerprint) fail("GES-CROSS-REPOSITORY", "The expected repository fingerprint does not match the physical repository.");
  const scanned = await scanStream(root, registry, streamId, acceptedFingerprints);
  if (!checkpoint) return Object.freeze({ integrity: "prefix-valid", completeness: "unknown", streamId, eventCount: scanned.events.length });
  const witness = scanned.events.find((event) => event.sequence === checkpoint.sequence);
  if (!witness || !checkpointMatches(witness, checkpoint)) fail("GES-CHECKPOINT", "The retained checkpoint is not present in this stream.");
  if (witness.sequence !== scanned.events.at(-1)?.sequence) return Object.freeze({ integrity: "prefix-valid", completeness: "unknown", streamId, eventCount: witness.sequence, checkpoint: Object.freeze({ ...checkpoint }) });
  return Object.freeze({ integrity: "valid", completeness: "verified", streamId, eventCount: scanned.events.length, checkpoint: Object.freeze({ ...checkpoint }) });
}

/** Query is a projection boundary: validation happens before any event is returned. */
export async function queryPortableGovernanceStream({ repositoryRoot, registryPath, repositoryFingerprint, streamId, checkpoint } = {}) {
  const verification = await verifyPortableGovernanceStream({ repositoryRoot, registryPath, repositoryFingerprint, streamId, checkpoint });
  const { root, acceptedFingerprints } = await assertPhysicalRoot(repositoryRoot);
  const { registry } = await loadRegistry(root, registryPath);
  const scanned = await scanStream(root, registry, streamId, acceptedFingerprints);
  const limit = verification.completeness === "verified" ? scanned.events.length : checkpoint?.sequence ?? scanned.events.length;
  return Object.freeze({ ...verification, events: Object.freeze(scanned.events.slice(0, limit).map((event) => Object.freeze({ ...event }))) });
}

/**
 * Query more than one closed portable stream in one call, keyed by streamId.
 * Composes the existing `queryPortableGovernanceStream` once per requested
 * stream, unchanged; each stream's own integrity/completeness/events (each
 * event still carrying its own origin/authorityClass/timeAssurance) is
 * preserved unflattened.
 */
export async function queryPortableGovernanceStreams({ repositoryRoot, registryPath, repositoryFingerprint, streamIds, checkpoints = {} } = {}) {
  if (!Array.isArray(streamIds) || streamIds.length === 0 || new Set(streamIds).size !== streamIds.length
    || streamIds.some((streamId) => !STREAMS.has(streamId))) fail("GES-MULTI-STREAM", "streamIds must be a non-empty array of unique closed-set stream identifiers.");
  if (!isRecord(checkpoints) || Object.keys(checkpoints).some((key) => !streamIds.includes(key))) fail("GES-MULTI-STREAM", "checkpoints must be a plain object whose keys are a subset of streamIds.");
  const results = [];
  for (const streamId of streamIds) {
    results.push(await queryPortableGovernanceStream({ repositoryRoot, registryPath, repositoryFingerprint, streamId, checkpoint: checkpoints[streamId] ?? null }));
  }
  return Object.freeze({
    schema: "pipeline.governance-multi-stream-query.v1",
    authority: "non-authoritative",
    streams: Object.freeze(Object.fromEntries(streamIds.map((streamId, index) => [streamId, results[index]]))),
  });
}
