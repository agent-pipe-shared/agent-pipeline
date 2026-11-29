// SPDX-License-Identifier: SUL-1.0

/** Provider-neutral, read-only verifier for installer-owned plugin receipts. */
import { createHash } from "node:crypto";
import { isAbsolute, join, relative, sep } from "node:path";
import { observePublicCoreIdentity, observeRunnerPublicCoreIdentity, snapshotPhysicalPluginRoot } from "./public-core-observation.mjs";
import { evaluateProvenanceAdmission } from "./provenance-envelope.mjs";
import { captureIdentities, lookup as receiptLookup, record as receiptRecord } from "./verdict-receipt.mjs";

export const INSTALLED_PLUGIN_ATTESTATION_SCHEMA = "pipeline.installed-plugin-attestation.v1";
const RESULT_SCHEMA = "pipeline.installed-plugin-attestation-verification.v1";
const SHA256 = /^[0-9a-f]{64}$/u;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,127}$/u;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))(?!.*\\)(?!.*\0)[^\r\n]+$/u;

const hash = (value) => createHash("sha256").update(value).digest("hex");
const exact = (value, keys) => value !== null && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
const safeInteger = (value) => Number.isSafeInteger(value) && value >= 0;
const identityNumberKeys = ["dev", "ino", "mode", "uid", "gid", "nlink", "size"];
const identityTimeKeys = ["mtimeNs", "ctimeNs"];
const identityKeys = [...identityNumberKeys, ...identityTimeKeys];

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function rejected(code) {
  return Object.freeze({ schema: RESULT_SCHEMA, status: "rejected", reasonCodes: Object.freeze([code]) });
}

function unavailable(code) {
  return Object.freeze({ schema: RESULT_SCHEMA, status: "unavailable", reasonCodes: Object.freeze([code]) });
}

function pathOutside(root, candidate) {
  if (!isAbsolute(candidate)) return false;
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? false : rel !== "";
}

function capturedIdentity(info) {
  return {
    dev: Number(info.dev), ino: Number(info.ino), mode: Number(info.mode), uid: Number(info.uid),
    gid: Number(info.gid), nlink: Number(info.nlink), size: Number(info.size),
    mtimeNs: String(info.mtimeNs), ctimeNs: String(info.ctimeNs),
  };
}

// NTFS and ReFS file ids are 64-bit values (the sequence number sits in the high bits), so a real inode routinely
// exceeds 2^53 and arrives here as a rounded double. It is only an opaque discriminator, so native Windows accepts any
// non-negative integer up to 2^64; every other platform keeps the exact safe-integer rule.
const windowsFileId = (value) => Number.isInteger(value) && value >= 0 && value <= 2 ** 64;

function identityValid(value, { windows = false } = {}) {
  return exact(value, identityKeys)
    && identityNumberKeys.every((key) => safeInteger(value[key]) || (windows && key === "ino" && windowsFileId(value[key])))
    && identityTimeKeys.every((key) => /^(?:0|[1-9][0-9]*)$/u.test(value[key] ?? ""));
}

function identitySha256(value) {
  return hash(canonical(value));
}

// Threat model (PO decision 2026-10-17): the pipeline protects against the agent, not against other local OS accounts;
// the host is protected by the OS login. Native Windows reports synthetic POSIX mode bits (0o666 / 0o777) that carry no
// information, so there (`windows`) the mode-bit gate is not evaluated at all; the identity shape and the link-count
// rule still apply. Every other platform keeps the owner-only mode gate unchanged.
function restrictive(identity, { directory = false, windows = false } = {}) {
  if (!identityValid(identity, { windows }) || (!windows && (identity.mode & 0o022) !== 0)) return false;
  return directory ? identity.nlink >= 1 : identity.nlink === 1;
}

function physicalTreeIdentity(snapshot) {
  return hash(canonical({
    root: capturedIdentity(snapshot.rootIdentity),
    directories: snapshot.directoryIdentities.map(({ path, identity }) => ({ path, identity: capturedIdentity(identity) })),
    files: snapshot.files.map(({ path, identity }) => ({ path, identity: capturedIdentity(identity) })),
  }));
}

// C71 V (ADR-0127 Decision 3, content fact): an OPT-IN verdict receipt for a `verified` result. The caller passes `verdictReceipt: { treeRoot }` (an existing
// `<git-common-dir>/agent-pipeline`; this verifier has no repository of its own), so without it nothing changes. A hit needs every installed
// directory and file plus the installer receipt to keep path, file id, ctime, size and mtime, within 64 KiB: a tree with more than RECEIPT_MAX_OBJECTS
// objects is never recorded (a real plugin tree is far larger and is still hashed). Only `unattested-local-copy`: `local-development` also depends on Git
// state and `signed-release` on a release attestation that no bound file carries.
const RECEIPT_MAX_OBJECTS = 200;
function receiptSubject(input, policy, platform) {
  return ["attestation", hash(canonical({ provider: input.provider, plugin: input.plugin, installedPluginRoot: input.installedPluginRoot, source: input.source, protectedPaths: input.protectedPaths, policy, platform }))];
}
const objectPath = (root, relativePath) => (relativePath === "" ? root : join(root, ...relativePath.split("/")));

function validateInput(input) {
  if (!exact(input, ["provider", "plugin", "installedPluginRoot", "source", "protectedPaths"])
    || !ID.test(input.provider ?? "")
    || !exact(input.plugin, ["name", "version"]) || !ID.test(input.plugin.name ?? "") || !VERSION.test(input.plugin.version ?? "")
    || typeof input.installedPluginRoot !== "string" || !isAbsolute(input.installedPluginRoot)
    || !Array.isArray(input.protectedPaths) || input.protectedPaths.length === 0
    || !input.protectedPaths.every((path) => typeof path === "string" && SAFE_PATH.test(path))
    || new Set(input.protectedPaths).size !== input.protectedPaths.length
    || [...input.protectedPaths].sort().join("\0") !== input.protectedPaths.join("\0")) return false;
  if (exact(input.source, ["class", "sourcePluginRoot"]) && input.source.class === "local-development") {
    return typeof input.source.sourcePluginRoot === "string" && isAbsolute(input.source.sourcePluginRoot);
  }
  if (exact(input.source, ["class"]) && input.source.class === "unattested-local-copy") {
    return true;
  }
  return exact(input.source, ["class"]) && input.source.class === "signed-release";
}

function parseAuthority(value, { windows = false } = {}) {
  if (!exact(value, ["receiptBytes", "receiptIdentity", "releaseAttestation"])
    || !(typeof value.receiptBytes === "string" || Buffer.isBuffer(value.receiptBytes))
    || !exact(value.receiptIdentity, ["physicalPath", "physicalPathSha256", ...identityKeys, "contentSha256"])
    || typeof value.receiptIdentity.physicalPath !== "string" || !isAbsolute(value.receiptIdentity.physicalPath)
    || value.receiptIdentity.physicalPathSha256 !== hash(value.receiptIdentity.physicalPath)
    || !SHA256.test(value.receiptIdentity.contentSha256 ?? "")
    || !identityValid(Object.fromEntries(identityKeys.map((key) => [key, value.receiptIdentity[key]])), { windows })) return null;
  const bytes = Buffer.from(value.receiptBytes);
  if (hash(bytes) !== value.receiptIdentity.contentSha256 || bytes.length !== value.receiptIdentity.size) return null;
  let receipt;
  try { receipt = JSON.parse(bytes.toString("utf8")); } catch { return null; }
  return { ...value, receipt, bytes };
}

function releasePolicyValid(value, input) {
  return exact(value, ["schema", "provider", "plugin", "keyReference", "publicKeySha256", "builderDigest"])
    && value.schema === "pipeline.installed-plugin-host-policy.v1"
    && value.provider === input.provider
    && exact(value.plugin, ["name", "version"])
    && value.plugin.name === input.plugin.name && value.plugin.version === input.plugin.version
    && typeof value.keyReference === "string" && value.keyReference.length > 0
    && SHA256.test(value.publicKeySha256 ?? "") && SHA256.test(value.builderDigest ?? "");
}

function sourceValid(value, sourceClass) {
  if (sourceClass === "local-development") return exact(value, ["class", "repository", "branch", "commit", "tree"])
    && value.class === sourceClass && typeof value.repository === "string" && value.repository.length > 0
    && typeof value.branch === "string" && value.branch.length > 0 && OID.test(value.commit ?? "") && OID.test(value.tree ?? "");
  if (sourceClass === "unattested-local-copy") return exact(value, ["class", "note"])
    && value.class === sourceClass && value.note === "explicit-operator-gitless-copy";
  return exact(value, ["class", "envelope"]) && value.class === "signed-release";
}

/** Schema-covered item checks plus runtime-owned path-key/order semantics. */
export function validateInstalledProtectedFiles(files) {
  if (!Array.isArray(files) || files.length === 0
    || !files.every((entry) => exact(entry, ["path", "sha256"]) && SAFE_PATH.test(entry.path ?? "") && SHA256.test(entry.sha256 ?? ""))) {
    return Object.freeze({ valid: false, code: "IPA-PROTECTED-FILES-SCHEMA" });
  }
  if (new Set(files.map(({ path }) => path)).size !== files.length) return Object.freeze({ valid: false, code: "IPA-PROTECTED-FILES-DUPLICATE-PATH" });
  const ordered = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (ordered.map(({ path }) => path).join("\0") !== files.map(({ path }) => path).join("\0")) return Object.freeze({ valid: false, code: "IPA-PROTECTED-FILES-ORDER" });
  return Object.freeze({ valid: true, code: "IPA-PROTECTED-FILES-VALID" });
}

function receiptValid(receipt, sourceClass) {
  return exact(receipt, ["schema", "receiptId", "provider", "plugin", "installed", "source", "protected"])
    && receipt.schema === INSTALLED_PLUGIN_ATTESTATION_SCHEMA && SHA256.test(receipt.receiptId ?? "")
    && ID.test(receipt.provider ?? "")
    && exact(receipt.plugin, ["name", "version"]) && ID.test(receipt.plugin.name ?? "") && VERSION.test(receipt.plugin.version ?? "")
    && exact(receipt.installed, ["physicalRootPathSha256", "physicalRootIdentitySha256", "contentSha256"])
    && [receipt.installed.physicalRootPathSha256, receipt.installed.physicalRootIdentitySha256, receipt.installed.contentSha256].every((v) => SHA256.test(v ?? ""))
    && sourceValid(receipt.source, sourceClass)
    && exact(receipt.protected, ["graphSha256", "files"])
    && SHA256.test(receipt.protected.graphSha256 ?? "")
    && validateInstalledProtectedFiles(receipt.protected.files).valid;
}

function receiptPayload(receipt) {
  const { receiptId: _receiptId, ...payload } = receipt;
  return payload;
}

/**
 * Verifies one complete installed tree against an authority obtained without a
 * caller-supplied receipt/key path. `readExternalReceipt` is the future
 * installer receipt boundary and is invoked only with computed identity
 * claims. Signed releases additionally require a separately bound
 * `trustedHostPolicy`; the receipt reader cannot select its key or builder.
 */
export function verifyInstalledPluginAttestation(input = {}, {
  readExternalReceipt,
  trustedHostPolicy = null,
  // The generic observer reads the Codex manifest profile and cannot observe an Antigravity tree at all, so an Antigravity input
  // defaults to its own runner profile - the one that accepts the generated runner view, and only as the exact transform of the source.
  observeLocal = (value, deps) => input?.provider === "antigravity" ? observeRunnerPublicCoreIdentity("antigravity", value, deps) : observePublicCoreIdentity(value, deps),
  snapshot = snapshotPhysicalPluginRoot,
  platform = process.platform,
  verdictReceipt = null,
} = {}) {
  try {
    if (!validateInput(input) || typeof readExternalReceipt !== "function" || typeof observeLocal !== "function" || typeof snapshot !== "function") return rejected("IPA-INPUT");
    // `platform` is a test seam so any host can drive the win32 branch: native Windows skips only the POSIX mode bits
    // (see `restrictive`) and accepts its 64-bit file ids (see `identityValid`).
    const windows = platform === "win32";
    if (input.source.class === "signed-release" && trustedHostPolicy === null) return unavailable("IPA-RELEASE-POLICY-UNAVAILABLE");
    if (input.source.class === "signed-release" && !releasePolicyValid(trustedHostPolicy, input)) return rejected("IPA-RELEASE-POLICY");
    if ((input.source.class === "local-development" || input.source.class === "unattested-local-copy") && trustedHostPolicy !== null) return rejected("IPA-LOCAL-AUTHORITY-SHAPE");
    const receiptTree = typeof verdictReceipt?.treeRoot === "string" && input.source.class === "unattested-local-copy" ? verdictReceipt.treeRoot : null;
    const receiptKey = receiptTree === null ? null : receiptSubject(input, trustedHostPolicy, platform);
    const receiptTime = verdictReceipt?.now === undefined ? {} : { now: verdictReceipt.now };
    const hit = receiptKey === null ? null : receiptLookup("attestation", receiptKey, undefined, { treeRoot: receiptTree, ...receiptTime });
    if (hit !== null) {
      const { request: cached, receiptId, externalReceiptIdentitySha256 } = hit.result;
      return Object.freeze({ schema: RESULT_SCHEMA, status: "verified", request: Object.freeze({ ...cached, plugin: Object.freeze({ ...cached.plugin }) }), receiptId, externalReceiptIdentitySha256 });
    }
    const installed = snapshot(input.installedPluginRoot);
    const bound = receiptKey !== null && installed.files.length + installed.directoryIdentities.length <= RECEIPT_MAX_OBJECTS
      ? captureIdentities([...installed.directoryIdentities, ...installed.files].map(({ path }) => objectPath(installed.root, path)), { content: true })
      : null;
    const rootIdentity = capturedIdentity(installed.rootIdentity);
    const initialPhysicalTreeIdentity = physicalTreeIdentity(installed);
    // Native Windows compares the exact (not double-rounded) dev/ino pair: two distinct 64-bit file ids can round to one number.
    const exactInode = (identity) => `${String(identity.dev)}\0${String(identity.ino)}`;
    const physicalEntries = [
      ...installed.directoryIdentities.map(({ path, identity }) => ({ path: `d:${path}`, identity: capturedIdentity(identity), inode: exactInode(identity) })),
      ...installed.files.map(({ path, identity }) => ({ path: `f:${path}`, identity: capturedIdentity(identity), inode: exactInode(identity) })),
    ];
    if (new Set(physicalEntries.map(({ path }) => path)).size !== physicalEntries.length
      || new Set(physicalEntries.map(({ identity, inode }) => windows ? inode : `${identity.dev}\0${identity.ino}`)).size !== physicalEntries.length) return rejected("IPA-DUPLICATE-STRUCTURE");
    if (!restrictive(rootIdentity, { directory: true, windows })) return rejected("IPA-INSTALLED-PERMISSIONS");
    for (const directory of installed.directoryIdentities) {
      const identity = capturedIdentity(directory.identity);
      if (!restrictive(identity, { directory: true, windows }) || identity.uid !== rootIdentity.uid || identity.gid !== rootIdentity.gid) return rejected("IPA-INSTALLED-PERMISSIONS");
    }
    for (const file of installed.files) {
      const identity = capturedIdentity(file.identity);
      if (!restrictive(identity, { windows }) || identity.uid !== rootIdentity.uid || identity.gid !== rootIdentity.gid) return rejected("IPA-INSTALLED-PERMISSIONS");
    }
    const protectedFiles = input.protectedPaths.map((path) => {
      const entry = installed.files.find((file) => file.path === path);
      if (!entry) throw Object.assign(new Error("protected"), { code: "IPA-PROTECTED-MISSING" });
      return { path, sha256: entry.sha256 };
    });
    const protectedGraphSha256 = hash(canonical(protectedFiles));
    let localObservation = null;
    if (input.source.class === "local-development") {
      localObservation = observeLocal({ sourcePluginRoot: input.source.sourcePluginRoot, installedPluginRoot: input.installedPluginRoot });
      if (localObservation?.status !== "ready") return rejected("IPA-LOCAL-SOURCE-UNVERIFIED");
      if (localObservation.plugin.name !== input.plugin.name || localObservation.plugin.version !== input.plugin.version
        || localObservation.plugin.contentSha256 !== installed.contentSha256) return rejected("IPA-LOCAL-SOURCE-MISMATCH");
    }
    const request = Object.freeze({
      schema: "pipeline.installed-plugin-attestation-authority-request.v1",
      provider: input.provider,
      plugin: Object.freeze({ ...input.plugin }),
      sourceClass: input.source.class,
      physicalRootPathSha256: hash(installed.root),
      physicalRootIdentitySha256: identitySha256(rootIdentity),
      installedContentSha256: installed.contentSha256,
      protectedGraphSha256,
    });
    const authority = parseAuthority(readExternalReceipt(request), { windows });
    if (authority === null) return rejected("IPA-AUTHORITY");
    if (!pathOutside(installed.root, authority.receiptIdentity.physicalPath)
      || (input.source.class === "local-development" && !pathOutside(input.source.sourcePluginRoot, authority.receiptIdentity.physicalPath))) return rejected("IPA-RECEIPT-LOCAL");
    const receiptFileIdentity = Object.fromEntries(identityKeys.map((key) => [key, authority.receiptIdentity[key]]));
    if (!restrictive(receiptFileIdentity, { windows }) || receiptFileIdentity.uid !== rootIdentity.uid || receiptFileIdentity.gid !== rootIdentity.gid) return rejected("IPA-RECEIPT-PERMISSIONS");
    const receipt = authority.receipt;
    if (!receiptValid(receipt, input.source.class) || receipt.receiptId !== hash(canonical(receiptPayload(receipt)))) return rejected("IPA-RECEIPT");
    if (receipt.provider !== input.provider || receipt.plugin.name !== input.plugin.name || receipt.plugin.version !== input.plugin.version) return rejected("IPA-IDENTITY-MISMATCH");
    if (receipt.installed.physicalRootPathSha256 !== request.physicalRootPathSha256
      || receipt.installed.physicalRootIdentitySha256 !== request.physicalRootIdentitySha256
      || receipt.installed.contentSha256 !== request.installedContentSha256) return rejected("IPA-INSTALLED-MISMATCH");
    if (receipt.protected.graphSha256 !== protectedGraphSha256 || canonical(receipt.protected.files) !== canonical(protectedFiles)) return rejected("IPA-PROTECTED-MISMATCH");
    if (input.source.class === "local-development") {
      if (authority.releaseAttestation !== null) return rejected("IPA-LOCAL-AUTHORITY-SHAPE");
      if (canonical(receipt.source) !== canonical({ class: "local-development", ...localObservation.candidate })) return rejected("IPA-LOCAL-PROVENANCE-MISMATCH");
    } else if (input.source.class === "unattested-local-copy") {
      if (authority.releaseAttestation !== null) return rejected("IPA-LOCAL-AUTHORITY-SHAPE");
      if (canonical(receipt.source) !== canonical({ class: "unattested-local-copy", note: "explicit-operator-gitless-copy" })) return rejected("IPA-LOCAL-PROVENANCE-MISMATCH");
    } else {
      const releaseClaimsSha256 = hash(canonical({
        provider: receipt.provider, plugin: receipt.plugin, installed: receipt.installed,
        protected: receipt.protected, sourceClass: receipt.source.class,
      }));
      const envelope = receipt.source.envelope;
      const admission = evaluateProvenanceAdmission({
        boundary: "readback", envelope,
        expected: {
          candidate: envelope?.candidate,
          subject: { id: "installed-plugin-release", sha256: releaseClaimsSha256 },
          materials: [{ id: "protected-graph", kind: "installed-plugin", sha256: protectedGraphSha256 }],
          builderDigest: trustedHostPolicy.builderDigest,
          attestation: { keyReference: trustedHostPolicy.keyReference, publicKeySha256: trustedHostPolicy.publicKeySha256 },
        },
        attestation: authority.releaseAttestation,
      });
      if (!admission.allowed) return rejected("IPA-RELEASE-PROVENANCE");
    }
    const finalInstalled = snapshot(input.installedPluginRoot);
    if (finalInstalled.contentSha256 !== installed.contentSha256
      || physicalTreeIdentity(finalInstalled) !== initialPhysicalTreeIdentity) return rejected("IPA-INSTALLED-CHANGED");
    if (input.source.class === "local-development") {
      // The installer authority call is outside this process and can take an
      // arbitrary amount of time. Re-observe Git cleanliness/candidate plus
      // complete source↔installed equivalence after it returns, and require
      // the result to be byte-for-byte the same authority we admitted above.
      // This prevents an old candidate from being attributed to a source (or
      // matching installed copy) replaced while the receipt was read.
      const finalLocalObservation = observeLocal({
        sourcePluginRoot: input.source.sourcePluginRoot,
        installedPluginRoot: input.installedPluginRoot,
      });
      if (finalLocalObservation?.status !== "ready"
        || canonical(finalLocalObservation) !== canonical(localObservation)) return rejected("IPA-LOCAL-SOURCE-CHANGED");
    }
    const verified = Object.freeze({
      schema: RESULT_SCHEMA,
      status: "verified",
      request,
      receiptId: receipt.receiptId,
      externalReceiptIdentitySha256: hash(canonical(authority.receiptIdentity)),
    });
    if (bound !== null) {
      const external = captureIdentities([authority.receiptIdentity.physicalPath], { content: true });
      if (external !== null && external[0].ctimeNs === authority.receiptIdentity.ctimeNs && external[0].mtimeNs === authority.receiptIdentity.mtimeNs) {
        const { schema: _schema, ...result } = verified;
        receiptRecord("attestation", receiptKey, [...bound, ...external], { treeRoot: receiptTree, result, ...receiptTime });
      }
    }
    return verified;
  } catch (error) {
    return rejected(error?.code === "IPA-PROTECTED-MISSING" ? error.code : "IPA-OBSERVATION");
  }
}
