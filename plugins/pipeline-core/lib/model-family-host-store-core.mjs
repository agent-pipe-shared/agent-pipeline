// SPDX-License-Identifier: SUL-1.0
// Guard module "model-family-host-store-core" (layer 0), split out of model-family-host-store.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { canonicalizeJson, parseStrictJson } from "./governance-event.mjs";

export const SHA = /^[a-f0-9]{64}$/u;

export const OID = /^[a-f0-9]{40}$/u;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export const ROUTERS = new Set(["codex", "claude", "antigravity"]);

export const MAX_BYTES = 1024 * 1024;

export const MAX_RECEIPTS = 4096;

export const RETRIES = 2;

export const FRESH_MS = 60_000;

export const MARKER = "activation.json";

export const STATE = "current.json";

const RECEIPTS = "receipts";

export const LOCK = ".writer.lock";

export const frozenHandles = new WeakSet();

export const driverContexts = new WeakMap();

const MAX_NATIVE_REQUEST_BYTES = 7 * 1024 * 1024;

const MAX_NATIVE_REQUEST_DEPTH = 64;

const MAX_NATIVE_REQUEST_NODES = 100_000;

export const fail = (code, retryable = false) => ({ ok: false, code, retryable });

export const digest = (value) => createHash("sha256").update(canonicalizeJson(value)).digest("hex");

export const own = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");

export const invocationTuple = (key) => JSON.stringify([key.runner, key.installationBindingSha256,
  key.accountBindingSha256, key.sessionId, key.invocationId]);

const slotTuple = (a) => JSON.stringify([a.runner, a.taskRoute, a.role, a.effort, a.familyId]);

export function frozenClone(value) {
  const copy = structuredClone(value);
  const seen = new WeakSet();
  const freeze = (item) => {
    if (!item || typeof item !== "object" || seen.has(item)) return item;
    seen.add(item);
    for (const child of Object.values(item)) freeze(child);
    return Object.freeze(item);
  };
  return freeze(copy);
}

export function deeplyFrozen(value, seen = new WeakSet()) {
  if (!value || typeof value !== "object" || seen.has(value)) return true;
  seen.add(value);
  return Object.isFrozen(value) && Object.values(value).every((child) => deeplyFrozen(child, seen));
}

export function snapshotNativeRequest(input) {
  let nodes = 0;
  const clone = (value, depth, seen) => {
    nodes += 1;
    if (nodes > MAX_NATIVE_REQUEST_NODES || depth > MAX_NATIVE_REQUEST_DEPTH) throw new Error("NATIVE_REQUEST_BOUNDS");
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value !== "object" || seen.has(value)) throw new Error("NATIVE_REQUEST_VALUE");
    const proto = Object.getPrototypeOf(value);
    if (Array.isArray(value)) {
      if (proto !== Array.prototype || Object.getOwnPropertySymbols(value).length) throw new Error("NATIVE_REQUEST_ARRAY");
      if (Object.getOwnPropertyNames(value).length !== value.length + 1) throw new Error("NATIVE_REQUEST_ARRAY");
      seen.add(value);
      const result = [];
      for (let i = 0; i < value.length; i += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
        if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new Error("NATIVE_REQUEST_ARRAY");
        result.push(clone(descriptor.value, depth + 1, seen));
      }
      if (Object.keys(value).length !== value.length) throw new Error("NATIVE_REQUEST_ARRAY");
      seen.delete(value);
      return Object.freeze(result);
    }
    if (proto !== Object.prototype && proto !== null) throw new Error("NATIVE_REQUEST_OBJECT");
    if (Object.getOwnPropertySymbols(value).length) throw new Error("NATIVE_REQUEST_OBJECT");
    if (Object.getOwnPropertyNames(value).length !== Object.keys(value).length) throw new Error("NATIVE_REQUEST_OBJECT");
    seen.add(value);
    const result = Object.create(null);
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value")) throw new Error("NATIVE_REQUEST_OBJECT");
      result[key] = clone(descriptor.value, depth + 1, seen);
    }
    seen.delete(value);
    return Object.freeze(result);
  };
  const value = clone(input, 0, new WeakSet());
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Buffer.byteLength(canonicalizeJson(value), "utf8") > MAX_NATIVE_REQUEST_BYTES) throw new Error("NATIVE_REQUEST_BOUNDS");
  return value;
}

/**
 * Consume the one-shot private context passed only to the trusted launch
 * driver after S4 has admitted the native request and repeated its locked
 * prelaunch/candidate checks. The opaque handle cannot be reconstructed from
 * a receipt or checksum; the returned values retain the original S4 handle,
 * key/assignment and immutable native request snapshot.
 */
export function consumeModelFamilyHostDriverContext(context) {
  const held = context !== null && (typeof context === "object" || typeof context === "function")
    ? driverContexts.get(context) : null;
  if (!held || held.consumed) return fail("MODEL-FAMILY-DRIVER-CONTEXT-REQUIRED");
  held.consumed = true;
  return { ok: true, code: "MODEL-FAMILY-DRIVER-CONTEXT-READY", value: Object.freeze({
    rootDir: held.rootDir,
    invocation: held.invocation,
    key: held.invocation.key,
    assignment: held.invocation.assignment,
    prelaunchToken: held.prelaunchToken,
    nativeRequest: held.nativeRequest,
    revalidate: held.revalidate,
  }) };
}

export function validKey(key) {
  return own(key, ["runner", "installationBindingSha256", "accountBindingSha256", "sessionId", "invocationId"])
    && ROUTERS.has(key.runner) && SHA.test(key.installationBindingSha256 ?? "")
    && SHA.test(key.accountBindingSha256 ?? "") && ID.test(key.sessionId ?? "")
    && ID.test(key.invocationId ?? "");
}

export function validAssignment(a, authority) {
  if (!own(a, ["runner", "taskRoute", "role", "effort", "familyId"]) || !ROUTERS.has(a.runner)
    || typeof a.taskRoute !== "string" || !/^(?:profile|duty)\.[A-Za-z0-9_.-]{1,120}$/u.test(a.taskRoute)
    || !["frontier", "worker", "efficient"].includes(a.role)
    || !["low", "medium", "high", "xhigh", "max", "not-applicable"].includes(a.effort)
    || typeof a.familyId !== "string" || !/^[a-z][a-z0-9-]{0,31}$/u.test(a.familyId)) return false;
  return authority.assignments.filter((x) => x.runner === a.runner && x.taskRoute === a.taskRoute
    && x.role === a.role && x.effort === a.effort && x.familyId === a.familyId).length === 1;
}

export function resolverAssignment(authority, assignment) {
  const rows = authority.assignments.filter((x) => x.runner === assignment.runner
    && x.taskRoute === assignment.taskRoute && x.role === assignment.role && x.effort === assignment.effort
    && x.familyId === assignment.familyId);
  if (rows.length !== 1) return null;
  return { ...assignment, adapterContractSha256: rows[0].adapterContractSha256,
    minimumVersion: rows[0].minimumVersion, update: "latest" };
}

function assertNoLinks(path, allowMissingLeaf = false) {
  if (typeof path !== "string" || !path.startsWith("/")) throw new Error("STORE_ROOT");
  const absolute = resolve(path);
  if (absolute !== path || absolute === sep) throw new Error("STORE_ALIAS");
  const parts = absolute.split(sep).filter(Boolean);
  let cursor = sep;
  for (let index = 0; index < parts.length; index += 1) {
    cursor = join(cursor, parts[index]);
    let st;
    try { st = lstatSync(cursor); }
    catch (error) {
      if (allowMissingLeaf && index === parts.length - 1 && error?.code === "ENOENT") return;
      throw error;
    }
    if (st.isSymbolicLink() || realpathSync(cursor) !== cursor) throw new Error("STORE_LINK");
    if (index < parts.length - 1 && !st.isDirectory()) throw new Error("STORE_ANCESTOR");
  }
}

function ensureDir(path, create) {
  assertNoLinks(path, true);
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) { if (error?.code !== "EEXIST") throw error; }
  }
  assertNoLinks(path);
  const st = lstatSync(path);
  if (!st.isDirectory() || (st.mode & 0o077) !== 0) throw new Error("STORE_PERMISSIONS");
}

function safeRead(path, limit = MAX_BYTES) {
  const before = lstatSync(path);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size < 1
    || before.size > limit || (before.mode & 0o077) !== 0) throw new Error("STORE_FILE");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const pinned = fstatSync(fd);
    if (!pinned.isFile() || pinned.nlink !== 1 || pinned.dev !== before.dev || pinned.ino !== before.ino
      || pinned.size !== before.size || (pinned.mode & 0o077) !== 0) throw new Error("STORE_RACE");
    const bytes = readFileSync(fd);
    const after = fstatSync(fd);
    const named = lstatSync(path);
    if (bytes.length !== after.size || after.dev !== pinned.dev || after.ino !== pinned.ino
      || after.size !== pinned.size || after.mtimeMs !== pinned.mtimeMs
      || named.dev !== pinned.dev || named.ino !== pinned.ino || named.isSymbolicLink()) throw new Error("STORE_RACE");
    return bytes;
  } finally { closeSync(fd); }
}

function writeNew(path, value, limit = MAX_BYTES) {
  const bytes = Buffer.from(`${canonicalizeJson(value)}\n`, "utf8");
  if (bytes.length > limit) throw new Error("STORE_SIZE");
  const temp = join(dirname(path), `.stage-${randomBytes(16).toString("hex")}`);
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
    | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = writeSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count < 1) throw new Error("STORE_WRITE");
      offset += count;
    }
    fsyncSync(fd);
    if (fstatSync(fd).size !== bytes.length) throw new Error("STORE_WRITE");
    linkSync(temp, path);
  } finally {
    closeSync(fd);
    try { unlinkSync(temp); } catch {}
  }
  syncDirectory(dirname(path));
}

function replaceAtomic(path, value) {
  const bytes = Buffer.from(`${canonicalizeJson(value)}\n`, "utf8");
  if (bytes.length > MAX_BYTES) throw new Error("STORE_SIZE");
  const temp = join(dirname(path), `.stage-${randomBytes(16).toString("hex")}`);
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
    | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const count = writeSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count < 1) throw new Error("STORE_WRITE");
      offset += count;
    }
    fsyncSync(fd);
    if (fstatSync(fd).size !== bytes.length) throw new Error("STORE_WRITE");
  } finally { closeSync(fd); }
  try {
    renameSync(temp, path);
    syncDirectory(dirname(path));
  } finally { try { unlinkSync(temp); } catch {} }
}

function syncDirectory(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    fsyncSync(fd);
  } catch (error) {
    if (!new Set(["EPERM", "EINVAL", "EISDIR", "EACCES", "ENOTSUP", "EBADF"]).has(error?.code)) throw error;
  } finally { if (fd !== undefined) closeSync(fd); }
}

export function strictObject(value, keys) { return own(value, keys); }

export function validateState(value) {
  if (!strictObject(value, ["schema", "generation", "activation", "authoritySha256", "pinStates", "watermarks", "invocationIndex"])
    || value.schema !== "pipeline.model-family-host-state.v1" || !Number.isSafeInteger(value.generation)
    || value.generation < 0 || value.activation !== "family-active" || !SHA.test(value.authoritySha256 ?? "")
    || !Array.isArray(value.pinStates) || value.pinStates.length > 512 || !Array.isArray(value.watermarks)
    || value.watermarks.length > MAX_RECEIPTS || !Array.isArray(value.invocationIndex)
    || value.invocationIndex.length > MAX_RECEIPTS) return false;
  const keys = new Set();
  const watermarks = new Set();
  for (const entry of value.invocationIndex) {
    if (!strictObject(entry, ["runner", "installationBindingSha256", "accountBindingSha256", "sessionId", "invocationId", "receiptSha256"])
      || !ROUTERS.has(entry.runner) || !SHA.test(entry.installationBindingSha256 ?? "")
      || !SHA.test(entry.accountBindingSha256 ?? "") || !ID.test(entry.sessionId ?? "")
      || !ID.test(entry.invocationId ?? "") || !SHA.test(entry.receiptSha256 ?? "")) return false;
    const key = invocationTuple(entry);
    if (keys.has(key)) return false;
    keys.add(key);
  }
  for (const pin of value.pinStates) {
    if (!strictObject(pin, ["scopeSha256", "decisionSha256", "revision", "state", "runner", "familyId", "role", "effort", "taskRoutes", "modelId"])
      || !SHA.test(pin.scopeSha256 ?? "") || !SHA.test(pin.decisionSha256 ?? "")
      || !Number.isSafeInteger(pin.revision) || pin.revision < 1 || !["pinned", "unpinned"].includes(pin.state)
      || !ROUTERS.has(pin.runner) || !/^[a-z][a-z0-9-]{0,31}$/u.test(pin.familyId ?? "")
      || !["frontier", "worker", "efficient"].includes(pin.role)
      || !["low", "medium", "high", "xhigh", "max", "not-applicable"].includes(pin.effort)
      || !Array.isArray(pin.taskRoutes) || pin.taskRoutes.length < 1 || pin.taskRoutes.length > 256
      || new Set(pin.taskRoutes).size !== pin.taskRoutes.length
      || pin.taskRoutes.some((r) => typeof r !== "string" || !/^(?:profile|duty)\.[A-Za-z0-9_.-]{1,120}$/u.test(r))
      || !(pin.modelId === null || (typeof pin.modelId === "string" && pin.modelId.length <= 128))) return false;
  }
  for (const mark of value.watermarks) {
    if (!strictObject(mark, ["runner", "installationBindingSha256", "accountBindingSha256", "familyId",
      "version", "admittedReceiptSha256"]) || !ROUTERS.has(mark.runner)
      || !SHA.test(mark.installationBindingSha256 ?? "") || !SHA.test(mark.accountBindingSha256 ?? "")
      || !/^[a-z][a-z0-9-]{0,31}$/u.test(mark.familyId ?? "")
      || !Array.isArray(mark.version) || mark.version.length < 1 || mark.version.length > 8
      || mark.version.some((n) => !Number.isSafeInteger(n) || n < 0) || !SHA.test(mark.admittedReceiptSha256 ?? "")) return false;
    const key = JSON.stringify([mark.runner, mark.installationBindingSha256, mark.accountBindingSha256, mark.familyId]);
    if (watermarks.has(key)) return false;
    watermarks.add(key);
  }
  return true;
}

export function receiptDigest(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { receiptSha256, ...preimage } = value;
  return SHA.test(receiptSha256 ?? "") && digest(preimage) === receiptSha256 ? receiptSha256 : null;
}

export function validInvocationReceipt(value) {
  const fields = ["schema", "kind", "runner", "sessionId", "invocationId", "candidateCommit", "candidateTree",
    "taskRoute", "role", "effort", "familyId", "releaseId", "version", "selectedModelId", "canonicalModelId",
    "groupingEvidenceSha256", "variantSelectionEvidenceSha256", "selection", "authoritySha256", "pinDecisionSha256",
    "adapterContractSha256", "discoverySha256", "compatibilityEvidenceSha256", "observedAt", "expiresAt",
    "storeGeneration", "watermarkBefore", "watermarkAfter", "packetBindingSha256", "receiptSha256"];
  return strictObject(value, fields) && value.schema === "pipeline.model-family-invocation.v2"
    && value.kind === "model-family-invocation" && ROUTERS.has(value.runner) && ID.test(value.sessionId ?? "")
    && ID.test(value.invocationId ?? "") && OID.test(value.candidateCommit ?? "") && OID.test(value.candidateTree ?? "")
    && typeof value.taskRoute === "string" && /^(?:profile|duty)\.[A-Za-z0-9_.-]{1,120}$/u.test(value.taskRoute)
    && ["frontier", "worker", "efficient"].includes(value.role)
    && ["low", "medium", "high", "xhigh", "max", "not-applicable"].includes(value.effort)
    && typeof value.familyId === "string" && /^[a-z][a-z0-9-]{0,31}$/u.test(value.familyId)
    && ID.test(value.releaseId ?? "") && Array.isArray(value.version) && value.version.length > 0
    && value.version.length <= 8 && value.version.every((n) => Number.isSafeInteger(n) && n >= 0)
    && typeof value.selectedModelId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(value.selectedModelId)
    && (value.canonicalModelId === null || (typeof value.canonicalModelId === "string" && value.canonicalModelId.length <= 128))
    && SHA.test(value.groupingEvidenceSha256 ?? "") && SHA.test(value.variantSelectionEvidenceSha256 ?? "")
    && ["latest", "explicit-po-pin"].includes(value.selection) && SHA.test(value.authoritySha256 ?? "")
    && (value.pinDecisionSha256 === null || SHA.test(value.pinDecisionSha256 ?? ""))
    && [value.adapterContractSha256, value.discoverySha256, value.compatibilityEvidenceSha256].every((s) => SHA.test(s ?? ""))
    && validTime(value.observedAt) && validTime(value.expiresAt) && Number.isSafeInteger(value.storeGeneration)
    && value.storeGeneration > 0 && (value.watermarkBefore === null || (Array.isArray(value.watermarkBefore)
      && value.watermarkBefore.length > 0 && value.watermarkBefore.length <= 8
      && value.watermarkBefore.every((n) => Number.isSafeInteger(n) && n >= 0)))
    && Array.isArray(value.watermarkAfter) && value.watermarkAfter.length > 0 && value.watermarkAfter.length <= 8
    && value.watermarkAfter.every((n) => Number.isSafeInteger(n) && n >= 0)
    && SHA.test(value.packetBindingSha256 ?? "") && SHA.test(value.receiptSha256 ?? "");
}

function sealState({ generation, authoritySha256,
  sourceProjectionSha256, watermarks, receiptIndex, pinStates = [] }) {
  void sourceProjectionSha256;
  const value = { schema: "pipeline.model-family-host-state.v1", generation,
    activation: "family-active", authoritySha256, pinStates, watermarks, invocationIndex: receiptIndex };
  return value;
}

export function isFresh(selection, nowMs) {
  const observed = Date.parse(selection.observedAt);
  const expires = Date.parse(selection.expiresAt);
  return Number.isFinite(observed) && Number.isFinite(expires) && observed <= nowMs
    && expires > nowMs && expires - observed <= FRESH_MS && nowMs - observed < FRESH_MS;
}

export function mapPin(verifiedPin, assignment) {
  if (!verifiedPin || verifiedPin.state !== "pinned") return null;
  const s = verifiedPin.decision.subject;
  if (s.runner !== assignment.runner || s.familyId !== assignment.familyId || s.role !== assignment.role
    || s.effort !== assignment.effort || !s.taskRoutes.includes(assignment.taskRoute)) return null;
  return { decisionSha256: verifiedPin.decisionSha256, authoritySha256: verifiedPin.authoritySha256,
    runner: s.runner, familyId: s.familyId, taskRoutes: s.taskRoutes, role: s.role, effort: s.effort,
    modelId: s.modelId, revision: s.revision };
}

export function createFilesystemStore(rootDir, diagnosticScope = null) {
  const root = resolve(rootDir ?? "");
  if (!root.startsWith(sep) || root === sep) throw new TypeError("absolute fixture store root required");
  const directory = join(root, "model-family-host");
  const receiptDir = join(directory, RECEIPTS);
  const markerPath = join(directory, MARKER);
  const statePath = join(directory, STATE);
  const lockPath = join(directory, LOCK);

  function prepare(create = false) {
    ensureDir(root, false);
    ensureDir(directory, create);
    ensureDir(receiptDir, create);
    return { directory, receiptDir, markerPath, statePath, lockPath };
  }

  function readMarker() {
    try {
      prepare(false);
      const marker = parseStrictJson(safeRead(markerPath, 16 * 1024));
      if (!strictObject(marker, ["schema", "activationId", "authoritySha256", "createdAt"])
        || marker.schema !== "pipeline.model-family-host-activation.v1" || !SHA.test(marker.activationId ?? "")
        || !SHA.test(marker.authoritySha256 ?? "") || typeof marker.createdAt !== "string") throw new Error("MARKER_SHAPE");
      return { ok: true, marker };
    } catch (error) {
      if (error?.code === "ENOENT") return { ok: true, marker: null };
      return fail("MODEL-FAMILY-ACTIVATION-UNCERTAIN");
    }
  }

  function readState() {
    const marker = readMarker();
    if (!marker.ok) return marker;
    if (!marker.marker) return fail("MODEL-FAMILY-INACTIVE");
    try {
      const pointer = parseStrictJson(safeRead(statePath, 16 * 1024));
      if (!strictObject(pointer, ["schema", "generation", "stateFile", "stateSha256"])
        || pointer.schema !== "pipeline.model-family-host-state-pointer.v1"
        || !Number.isSafeInteger(pointer.generation) || pointer.generation < 0
        || !SHA.test(pointer.stateSha256 ?? "")
        || pointer.stateFile !== `generation-${pointer.generation}-${pointer.stateSha256}.json`) return fail("MODEL-FAMILY-STATE-UNCERTAIN");
      const state = parseStrictJson(safeRead(join(directory, pointer.stateFile)));
      if (!validateState(state) || state.authoritySha256 !== marker.marker.authoritySha256
        || state.generation !== pointer.generation || digest(state) !== pointer.stateSha256) {
        return fail("MODEL-FAMILY-STATE-UNCERTAIN");
      }
      const receipts = [];
      const invocationEntries = [];
      for (const entry of state.invocationIndex) {
        const key = { runner: entry.runner, installationBindingSha256: entry.installationBindingSha256,
          accountBindingSha256: entry.accountBindingSha256, sessionId: entry.sessionId, invocationId: entry.invocationId };
        const value = parseStrictJson(safeRead(join(receiptDir, `${digest(key)}.json`)));
        if (!validInvocationReceipt(value) || value.receiptSha256 !== entry.receiptSha256
          || receiptDigest(value) !== entry.receiptSha256 || value.runner !== key.runner
          || value.sessionId !== key.sessionId || value.invocationId !== key.invocationId) {
          return fail("MODEL-FAMILY-RECEIPT-UNCERTAIN");
        }
        receipts.push(value);
        invocationEntries.push({ key, receipt: value });
      }
      return { ok: true, code: "MODEL-FAMILY-STATE-READ", state, receipts, invocationEntries,
        activation: marker.marker };
    } catch { return fail("MODEL-FAMILY-STATE-UNCERTAIN"); }
  }

  function lock() {
    prepare(true);
    const fd = openSync(lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
      | (constants.O_NOFOLLOW ?? 0), 0o600);
    fsyncSync(fd);
    closeSync(fd);
    syncDirectory(directory);
    return () => { unlinkSync(lockPath); syncDirectory(directory); };
  }

  function activate(authority) {
    if (!authority || typeof authority.authoritySha256 !== "string" || !SHA.test(authority.authoritySha256)
      || !strictObject(authority.authority?.candidateAtApproval, ["commit", "tree"])) return fail("MODEL-FAMILY-ACTIVATION-INVALID");
    try {
      prepare(true);
      const marker = { schema: "pipeline.model-family-host-activation.v1",
        activationId: createHash("sha256").update(randomBytes(32)).digest("hex"),
        authoritySha256: authority.authoritySha256, createdAt: new Date().toISOString() };
      try { writeNew(markerPath, marker, 16 * 1024); }
      catch (error) {
        if (error?.code !== "EEXIST") throw error;
        const prior = readMarker();
        if (!prior.ok || prior.marker?.authoritySha256 !== authority.authoritySha256) return fail("MODEL-FAMILY-ACTIVATION-CONFLICT");
      }
      const state = sealState({ generation: 0, authoritySha256: authority.authoritySha256,
        candidateAtApproval: authority.authority.candidateAtApproval,
        sourceProjectionSha256: digest(authority.assignments), watermarks: [], receiptIndex: [] });
      const stateSha256 = digest(state);
      const stateFile = `generation-0-${stateSha256}.json`;
      try { writeNew(join(directory, stateFile), state); }
      catch (error) {
        if (error?.code !== "EEXIST") throw error;
      }
      try { writeNew(statePath, { schema: "pipeline.model-family-host-state-pointer.v1", generation: 0, stateFile, stateSha256 }, 16 * 1024); }
      catch (error) {
        if (error?.code !== "EEXIST") throw error;
        const current = readState();
        if (!current.ok || current.state.authoritySha256 !== authority.authoritySha256) return fail("MODEL-FAMILY-STATE-UNCERTAIN");
      }
      return readState();
    } catch { return fail("MODEL-FAMILY-ACTIVATION-UNAVAILABLE"); }
  }

  function transitionAuthority({ expectedGeneration, expectedAuthoritySha256, successorAuthority, recheck } = {}) {
    if (!Number.isSafeInteger(expectedGeneration) || !SHA.test(expectedAuthoritySha256 ?? "")
      || !successorAuthority?.authority || !SHA.test(successorAuthority.authoritySha256 ?? "")
      || successorAuthority.authoritySha256 === expectedAuthoritySha256 || typeof recheck !== "function") {
      return fail("MODEL-FAMILY-SUCCESSOR-INPUT");
    }
    let release;
    try {
      release = lock();
      const current = readState();
      if (!current.ok) return current;
      if (current.state.generation !== expectedGeneration
        || current.state.authoritySha256 !== expectedAuthoritySha256) return fail("CONCURRENT_RESELECTION_REQUIRED", true);
      const marker = readMarker();
      if (!marker.ok || marker.marker?.authoritySha256 !== expectedAuthoritySha256) {
        return fail("MODEL-FAMILY-AUTHORITY-SOURCE-SUPERSEDED");
      }
      const checked = recheck(current.state);
      if (!checked?.ok || checked.predecessor?.authoritySha256 !== expectedAuthoritySha256
        || checked.successor?.authoritySha256 !== successorAuthority.authoritySha256
        || checked.successor?.authority?.subject?.predecessorAuthoritySha256 !== expectedAuthoritySha256) {
        return checked?.ok ? fail("MODEL-FAMILY-SUCCESSOR-SOURCE-RACED", true) : checked;
      }
      const next = sealState({ generation: current.state.generation + 1,
        authoritySha256: successorAuthority.authoritySha256,
        sourceProjectionSha256: digest(successorAuthority.assignments), watermarks: current.state.watermarks,
        receiptIndex: current.state.invocationIndex, pinStates: [] });
      const stateSha256 = digest(next);
      const stateFile = `generation-${next.generation}-${stateSha256}.json`;
      writeNew(join(directory, stateFile), next);
      replaceAtomic(statePath, { schema: "pipeline.model-family-host-state-pointer.v1",
        generation: next.generation, stateFile, stateSha256 });
      replaceAtomic(markerPath, { ...marker.marker, authoritySha256: successorAuthority.authoritySha256 });
      const readback = readState();
      if (!readback.ok || readback.state.generation !== next.generation
        || readback.state.authoritySha256 !== successorAuthority.authoritySha256
        || readback.receipts.length !== current.receipts.length
        || readback.state.watermarks.length !== current.state.watermarks.length) return fail("MODEL-FAMILY-SUCCESSOR-READBACK");
      return { ok: true, code: "MODEL-FAMILY-AUTHORITY-SUPERSEDED", state: readback.state,
        predecessorAuthoritySha256: expectedAuthoritySha256,
        authoritySha256: successorAuthority.authoritySha256 };
    } catch (error) {
      if (error?.code === "EEXIST") return fail("CONCURRENT_RESELECTION_REQUIRED", true);
      const observed = readState();
      return observed.ok ? fail("MODEL-FAMILY-SUCCESSOR-UNAVAILABLE")
        : fail("MODEL-FAMILY-STATE-UNCERTAIN");
    } finally { try { release?.(); } catch {} }
  }

  function commit({ expectedGeneration, authority, assignment, key, proposal, now, recheck } = {}) {
    if (!Number.isSafeInteger(expectedGeneration) || !validKey(key) || !validAssignment(assignment, authority)
      || !proposal || proposal.authorityCeiling !== "pure-selection-proposal" || !validTime(now)) {
      return fail("MODEL-FAMILY-COMMIT-INPUT");
    }
    let release;
    try {
      release = lock();
      const current = readState();
      if (!current.ok) return current;
      if (current.state.generation !== expectedGeneration) return fail("CONCURRENT_RESELECTION_REQUIRED", true);
      if (current.state.authoritySha256 !== authority.authoritySha256) return fail("MODEL-FAMILY-AUTHORITY-SUPERSEDED");
      if (current.state.invocationIndex.some((r) => invocationTuple(r) === invocationTuple(key))) {
        const existing = current.invocationEntries.find((r) => invocationTuple(r.key) === invocationTuple(key))?.receipt;
        return existing ? { ok: true, code: "MODEL-FAMILY-REPLAY", receipt: existing, state: current.state }
          : fail("MODEL-FAMILY-RECEIPT-UNCERTAIN");
      }
      if (current.state.invocationIndex.length >= MAX_RECEIPTS) return fail("MODEL-FAMILY-RECEIPT-LIMIT");
      let commitAuthority = authority;
      let commitProposal = proposal;
      let commitNow = now;
      if (typeof recheck !== "function") return fail("MODEL-FAMILY-COMMIT-RECHECK-REQUIRED");
      const checked = recheck(current.state);
      if (!checked?.ok || checked.authority?.authoritySha256 !== authority.authoritySha256
        || checked.proposal?.authorityCeiling !== "pure-selection-proposal" || !validTime(checked.now)) {
        return checked?.ok ? fail("MODEL-FAMILY-AUTHORITY-SUPERSEDED") : checked;
      }
      commitAuthority = checked.authority;
      commitProposal = checked.proposal;
      commitNow = checked.now;
      const watermarkKey = JSON.stringify([key.runner, key.installationBindingSha256,
        key.accountBindingSha256, assignment.familyId]);
      const oldMark = current.state.watermarks.find((m) => JSON.stringify([m.runner,
        m.installationBindingSha256, m.accountBindingSha256, m.familyId]) === watermarkKey);
      const watermarkAfter = commitProposal.watermarkAfter;
      if (!Array.isArray(watermarkAfter) || watermarkAfter.length < 1 || watermarkAfter.length > 8
        || watermarkAfter.some((x) => !Number.isSafeInteger(x) || x < 0)) return fail("MODEL-FAMILY-WATERMARK-INVALID");
      const packetFields = { runner: key.runner, sessionId: key.sessionId, invocationId: key.invocationId,
        candidateCommit: checked.candidate.candidateCommit,
        candidateTree: checked.candidate.candidateTree, taskRoute: assignment.taskRoute,
        role: assignment.role, effort: assignment.effort, selectedModelId: commitProposal.selectedModelId,
        authoritySha256: commitAuthority.authoritySha256, observedAt: commitProposal.observedAt };
      const receiptBase = { schema: "pipeline.model-family-invocation.v2", kind: "model-family-invocation",
        runner: key.runner, sessionId: key.sessionId, invocationId: key.invocationId,
        candidateCommit: checked.candidate.candidateCommit,
        candidateTree: checked.candidate.candidateTree,
        taskRoute: assignment.taskRoute, role: assignment.role, effort: assignment.effort,
        familyId: assignment.familyId, releaseId: commitProposal.releaseId,
        version: commitProposal.version, selectedModelId: commitProposal.selectedModelId,
        canonicalModelId: commitProposal.canonicalModelId,
        groupingEvidenceSha256: commitProposal.groupingEvidenceSha256,
        variantSelectionEvidenceSha256: commitProposal.variantSelectionEvidenceSha256,
        selection: commitProposal.selection, authoritySha256: commitAuthority.authoritySha256,
        pinDecisionSha256: commitProposal.pinDecisionSha256,
        adapterContractSha256: commitProposal.adapterContractSha256,
        discoverySha256: commitProposal.discoverySha256,
        compatibilityEvidenceSha256: commitProposal.compatibilityEvidenceSha256,
        observedAt: commitProposal.observedAt, expiresAt: commitProposal.expiresAt,
        storeGeneration: current.state.generation + 1, watermarkBefore: oldMark?.version ?? null,
        watermarkAfter, packetBindingSha256: digest({ ...packetFields,
          installationBindingSha256: key.installationBindingSha256,
          accountBindingSha256: key.accountBindingSha256 }) };
      const receipt = { ...receiptBase, receiptSha256: digest(receiptBase) };
      if (!validInvocationReceipt(receipt)) return fail("MODEL-FAMILY-RECEIPT-SHAPE");
      const filename = `${digest(key)}.json`;
      const receiptPath = join(receiptDir, filename);
      let wroteNewReceipt = false;
      try { writeNew(receiptPath, receipt); wroteNewReceipt = true; }
      catch (error) {
        if (error?.code === "EEXIST") {
          const prior = parseStrictJson(safeRead(receiptPath));
          if (receiptDigest(prior) !== receipt.receiptSha256 || prior.runner !== key.runner
            || prior.sessionId !== key.sessionId || prior.invocationId !== key.invocationId) {
            return fail("MODEL-FAMILY-RECEIPT-COLLISION");
          }
        } else throw error;
      }
      if (wroteNewReceipt) interruptControlledModelReceiptWrite(diagnosticScope, receiptPath, receipt);
      const entry = { ...key, receiptSha256: receipt.receiptSha256 };
      const receiptIndex = [...current.state.invocationIndex, entry];
      const watermarks = current.state.watermarks.filter((m) => JSON.stringify([m.runner,
        m.installationBindingSha256, m.accountBindingSha256, m.familyId]) !== watermarkKey);
      if (!oldMark || compareVersion(watermarkAfter, oldMark.version) > 0) {
        watermarks.push({ runner: key.runner, installationBindingSha256: key.installationBindingSha256,
          accountBindingSha256: key.accountBindingSha256, familyId: assignment.familyId,
          version: watermarkAfter, admittedReceiptSha256: receipt.receiptSha256 });
      } else watermarks.push(oldMark);
      watermarks.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      const pinScope = checked.pinState ?? null;
      const pinStates = current.state.pinStates.filter((p) => p.scopeSha256 !== pinScope?.scopeSha256);
      if (pinScope) pinStates.push(pinScope);
      pinStates.sort((a, b) => a.scopeSha256.localeCompare(b.scopeSha256));
      const next = sealState({ generation: current.state.generation + 1,
        authoritySha256: commitAuthority.authoritySha256, watermarks, receiptIndex, pinStates });
      const stateSha256 = digest(next);
      const stateFile = `generation-${next.generation}-${stateSha256}.json`;
      writeNew(join(directory, stateFile), next);
      replaceAtomic(statePath, { schema: "pipeline.model-family-host-state-pointer.v1",
        generation: next.generation, stateFile, stateSha256 });
      const readback = readState();
      if (!readback.ok || readback.state.generation !== next.generation
        || readback.receipts.at(-1)?.receiptSha256 !== receipt.receiptSha256) return fail("MODEL-FAMILY-STATE-READBACK");
      return { ok: true, code: "MODEL-FAMILY-RECEIPT-APPENDED", receipt, state: readback.state };
    } catch (error) {
      if (modelWriteDiagnosticErrors.has(error)) throw error;
      return error?.code === "EEXIST" ? fail("CONCURRENT_RESELECTION_REQUIRED", true)
        : fail("MODEL-FAMILY-STORE-UNAVAILABLE");
    } finally { try { release?.(); } catch {} }
  }

  return Object.freeze({ activate, transitionAuthority, readState, commit });
}

export function compareVersion(left, right) {
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const a = left[i] ?? 0; const b = right[i] ?? 0;
    if (a !== b) return a < b ? -1 : 1;
  }
  return 0;
}

export function validTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

// AUTH-I08: actual physical model-store authority owner, no native promise.
export const modelAuthorityOwners = new Map(), modelAuthorityPorts = new WeakMap(), modelControlledDrivers = new WeakMap(), modelTerminalTokens = new WeakMap();

// Fixed METHOD-only physical write interruption. These maps issue no native authority.
export const modelDiagnosticControllers = new WeakMap(), modelWriteDiagnostics = new WeakMap();

const modelWriteDiagnosticErrors = new WeakSet();

function interruptControlledModelReceiptWrite(scope, receiptPath, receipt) {
  if (!scope || scope.active === null) return;
  const held = modelWriteDiagnostics.get(scope.active);
  if (!held || held.scope !== scope || !held.used || held.interrupted
    || modelDiagnosticControllers.get(held.controller)?.scope !== scope
    || !modelControlledDrivers.has(held.launchDriver)) return;
  const expected = Buffer.from(`${canonicalizeJson(receipt)}\n`, "utf8");
  if (!safeRead(receiptPath).equals(expected)) throw new Error("MODEL-DIAGNOSTIC-RECEIPT-RACED");
  let physicalError, fd;
  try {
    fd = openSync(receiptPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
      | (constants.O_NOFOLLOW ?? 0), 0o600);
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    physicalError = error;
  }
  if (!physicalError) {
    closeSync(fd);
    throw new Error("MODEL-DIAGNOSTIC-EXCLUSIVE-OPEN-UNEXPECTED");
  }
  held.interrupted = true;
  const error = new Error("controlled model write interrupted after genuine immutable receipt", { cause: physicalError });
  error.code = "MODEL-FAMILY-CONTROLLED-PARTIAL-WRITE";
  modelWriteDiagnosticErrors.add(error);
  throw error;
}
