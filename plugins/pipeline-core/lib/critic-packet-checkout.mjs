// SPDX-License-Identifier: SUL-1.0
/**
 * Candidate checkout reading and revalidation of scripts/critic-packet-preflight.mjs (candidate 33, layering slice C33-L3CR1): the Git
 * transport helper, the candidate inventory, the checkout observation and revalidation, and the two packet inspections, moved here
 * byte-identically so that lib files no longer import the script. The script imports from this file and re-exports every name it
 * exported before.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { loadManifest } from "./manifest.mjs";
import { revalidateHistoricalFreshReviewPacketBinding } from "./review-admission-read.mjs";
import { isSuccessfulSpawn } from "./successful-spawn.mjs";
import { GIT_NULL_DEVICE } from "./git-null-device.mjs";
import { assessWindowsPrivatePath } from "./windows-private-state.mjs";
import { CRITIC_PACKET_GOVERNANCE_INPUT_SCHEMA, validateCriticPacketGovernance } from "./critic-packet-governance.mjs";
import { snapshotPhysicalPluginRoot } from "./public-core-observation.mjs";
import { revalidateDiagnosticBundle } from "./critic-diagnostic-packet.mjs";
import { RECORD_SCHEMA, SESSION_REVIEW_TTL_SECONDS, SHA256, OID, CriticPacketError, fail, exactKeys, canonicalJson, sha256, readJson, packetContext, currentState } from "./critic-packet-preflight-read.mjs";

export const PACKET_DIFF_PATH = ".git/agent-pipeline-review.diff";

export function textCompare(left, right) { return left < right ? -1 : left > right ? 1 : 0; }

export function normalizePacketPath(value, label = "path") {
  if (typeof value !== "string" || value.length === 0 || value.length > 240 || value.trim() !== value
    || value.includes("\\") || value.includes("\0") || isAbsolute(value) || value.startsWith("./") || value.endsWith("/")) {
    fail("CPP-PATH", `${label} is not a normalized repository-relative path.`);
  }
  if (value.split("/").some((part) => part === "" || part === "." || part === "..")) {
    fail("CPP-PATH", `${label} is not a normalized repository-relative path.`);
  }
  return value;
}

export function git(root, args, { allowNonzero = false, timeout = 60_000, input = undefined } = {}) {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    // Packet Git is local candidate transport: repository config remains active,
    // while host system/global and inherited command-scope config are excluded.
    // Skip Git LFS smudge so disposable Critic checkouts do not materialize large
    // binary blobs (e.g. game assets) or time out on Windows.
    env: {
      LANG: "C", LC_ALL: "C", PATH: process.env.PATH ?? "",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: GIT_NULL_DEVICE,
      GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE, GIT_CONFIG_COUNT: "0",
      GIT_TERMINAL_PROMPT: "0",
      GIT_LFS_SKIP_SMUDGE: "1",
    },
    maxBuffer: 32 * 1024 * 1024,
    shell: false,
    timeout,
    input,
  });
  if (result.status === null || result.status === undefined
    || (result.status === 0 && !isSuccessfulSpawn(result))) {
    fail("CPP-GIT", `Git failed to start: ${result.error?.message ?? "unknown error"}`);
  }
  if (!allowNonzero && result.status !== 0) fail("CPP-GIT", `Git ${args[0]} failed.`);
  return result;
}

export function gitText(root, args) { return String(git(root, args).stdout).trim(); }
export function assertOid(value, objectFormat, label) {
  const length = objectFormat === "sha1" ? 40 : objectFormat === "sha256" ? 64 : 0;
  if (!OID.test(value) || value.length !== length) fail("CPP-REF", `${label} does not match ${objectFormat}.`);
  return value;
}

/**
 * C72 W3-K3 (C55): the ONE place the ruleset identity order is written. The ruleset id of a packet is NOT an object id (assertOid above demands the repository's format, 40 hex in a sha1 repository, for `ruleset.oid`): it is the
 * 64-hex content id of the loaded ruleset, taken in the order loaded identity, installed identity, content hash of the loaded plugin root. Pure over an observation of the pipeline-start preflight; the dispatch record
 * (scripts/dispatch-briefing-support-2.mjs) keeps its registry-lock wait and refusals and asks this for the order, and the Critic briefing and the packet use `loadedRulesetId` (lib/critic-briefing-build.mjs).
 * Never throws. @returns {{ id: string|null, source: "loaded"|"installed"|"content-hash"|null }}
 */
export function rulesetIdFromObservation(observation, { snapshot = snapshotPhysicalPluginRoot } = {}) {
  const usable = (identity) => (identity?.status === "available" && SHA256.test(String(identity.value)) ? identity.value : null);
  try {
    const loaded = usable(observation?.rulesetSource?.loadedIdentity);
    if (loaded !== null) return { id: loaded, source: "loaded" };
    const installed = usable(observation?.rulesetSource?.installedIdentity);
    if (installed !== null) return { id: installed, source: "installed" };
    if (typeof observation?.pluginRoot === "string" && observation.pluginRoot !== "") {
      const contentSha256 = snapshot(observation.pluginRoot)?.contentSha256;
      if (SHA256.test(String(contentSha256))) return { id: contentSha256, source: "content-hash" };
    }
  } catch { /* no source exists */ }
  return { id: null, source: null };
}

export function candidateInventory(checkout, objectFormat) {
  const output = git(checkout, ["ls-tree", "-r", "-z", "HEAD"]).stdout;
  const entries = [];
  for (const row of String(output).split("\0")) {
    if (!row) continue;
    const match = row.match(/^(\d{6}) (blob) ([a-f0-9]+)\t(.+)$/s);
    if (!match) fail("CPP-TREE", "Unexpected candidate tree entry.");
    const path = normalizePacketPath(match[4], "candidate path");
    entries.push({ path, blobOid: assertOid(match[3], objectFormat, "candidate blob"), readable: match[1] !== "120000" });
  }
  return entries.sort((left, right) => textCompare(left.path, right.path));
}

export function observeCheckout(checkout, candidateOid, candidateTree, creatorNonce) {
  if (gitText(checkout, ["status", "--porcelain=v1", "--untracked-files=all"]) !== "") fail("CPP-TREE", "Candidate checkout is not clean.");
  if (gitText(checkout, ["rev-parse", "HEAD"]) !== candidateOid || gitText(checkout, ["rev-parse", "HEAD^{tree}"]) !== candidateTree) {
    fail("CPP-TREE", "Candidate checkout ref or tree drifted.");
  }
  return {
    realPath: realpathSync(checkout),
    gitDir: realpathSync(join(checkout, ".git")),
    commonDir: realpathSync(join(checkout, ".git")),
    objectFormat: gitText(checkout, ["rev-parse", "--show-object-format"]),
    candidateOid,
    candidateTree,
    creatorNonce,
  };
}

export function assertLive(packet, now) {
  const time = new Date(now).getTime();
  if (!Number.isFinite(time) || time > new Date(packet.expiresAt).getTime()) fail("CPP-EXPIRED", "Packet expired.");
}

/** Read and revalidate one prepared immutable packet before any dispatch claim. */
export function inspectCandidatePacket({ controlRoot, packetId }, { now = new Date() } = {}) {
  const { packetDir, packet } = packetContext(controlRoot, packetId);
  assertLive(packet, now);
  if (currentState(packetDir, packet).phase !== "prepared") fail("CPP-INSPECT", "Packet is not prepared for authorization.");
  revalidateCandidate(packet);
  return { ok: true, code: "CPP-INSPECTED", packet };
}

export function revalidateCandidate(packet) {
  if(packet.coordinatorOnly?.historicalFreshReview!==undefined
    && !revalidateHistoricalFreshReviewPacketBinding(packet.coordinatorOnly.historicalFreshReview)) fail("CPP-HISTORICAL-ADMISSION","Historical fresh-review source or authority drifted.");
  const checkout = packet.checkout.realPath;
  const observed = observeCheckout(checkout, packet.candidate.commit, packet.candidate.tree, packet.checkout.creatorNonce);
  if (JSON.stringify(observed) !== JSON.stringify(packet.checkout)) fail("CPP-CHECKOUT", "Checkout identity drift.");
  if (!exactKeys(packet.diff, ["base", "commit", "path", "bytes", "sha256"])
    || packet.diff.base !== packet.candidate.base || packet.diff.commit !== packet.candidate.commit
    || packet.diff.path !== PACKET_DIFF_PATH || !Number.isSafeInteger(packet.diff.bytes) || packet.diff.bytes < 0
    || !SHA256.test(packet.diff.sha256)) fail("CPP-DIFF", "Packet diff binding is invalid.");
  let diffBytes;
  try {
    const info = lstatSync(join(checkout, packet.diff.path));
    if (!info.isFile() || info.isSymbolicLink() || (process.platform !== "win32" && (info.mode & 0o077) !== 0) || info.size !== packet.diff.bytes) fail("CPP-DIFF", "Packet diff snapshot is not a private exact regular file.");
    if (process.platform === "win32" && (assessWindowsPrivatePath(join(checkout, packet.diff.path)).status !== "secure" || assessWindowsPrivatePath(dirname(join(checkout, packet.diff.path))).status !== "secure")) fail("CPP-DIFF", "Packet diff snapshot Windows assurance is unavailable or insecure.");
    diffBytes = readFileSync(join(checkout, packet.diff.path));
  } catch (error) {
    if (error instanceof CriticPacketError) throw error;
    fail("CPP-DIFF", "Packet diff snapshot is missing or unreadable.");
  }
  const recomputed = String(git(checkout, ["diff", "--binary", "--no-ext-diff", packet.candidate.base, packet.candidate.commit, "--"]).stdout);
  if (sha256(diffBytes) !== packet.diff.sha256 || sha256(recomputed) !== packet.diff.sha256
    || Buffer.byteLength(recomputed) !== packet.diff.bytes) fail("CPP-DIFF", "Packet diff snapshot drifted from the fixed range.");
  const inventory = candidateInventory(checkout, packet.ruleset.objectFormat);
  const manifestResult = loadManifest(checkout);
  if (manifestResult.status === "invalid") fail("CPP-MANIFEST", "Candidate manifest became invalid.");
  const source = {
    schema: CRITIC_PACKET_GOVERNANCE_INPUT_SCHEMA,
    manifest: manifestResult.status === "ok" ? manifestResult.manifest : null,
    candidateFiles: inventory,
    changedPaths: packet.diffPaths,
  };
  const validated = validateCriticPacketGovernance(source, packet.governance);
  if (!validated.ok) fail(validated.code, "Candidate governance drift.");
  for (const reference of packet.references) {
    const entry = inventory.find(({ path }) => path === reference.path);
    if (!entry?.readable || entry.blobOid !== reference.candidateBlobOid) fail("CPP-REFERENCE", `Reference drift: ${reference.path}`);
  }
  if (packet.diagnostics !== undefined) {
    // The checkout holds the candidate commit only, while a diagnostic made behind evidence-only follower commits names a later head: those commits are read from the
    // repository that prepared the packet, whose Git common directory is the packet root's grandparent (<common>/agent-pipeline/critic-packets/<id>/checkout).
    // Nothing else is read from it; a directory that is not that repository fails the follower check closed.
    const followerRoot = resolve(checkout, "..", "..", "..", "..");
    try { revalidateDiagnosticBundle({ checkout, candidate: packet.candidate, bundle: packet.diagnostics, followerRoot }); }
    catch { fail("CPP-DIAGNOSTIC", "Diagnostic snapshot drifted or is invalid."); }
  }
}

/** Read back the exact durable claim without issuing a new one. */
export function inspectClaimedCandidatePacket({ controlRoot, packetId }, { now = new Date(), allowLegacyPreAssurance = false } = {}) {
  const { packetDir, packet } = packetContext(controlRoot, packetId, { allowLegacyPreAssurance });
  revalidateCandidate(packet);
  const state = currentState(packetDir, packet);
  if (state.phase !== "claimed" || state.revision !== 2) fail("CPP-CLAIM-READ", "Packet is not in its claimed phase.");
  const claim = readJson(join(packetDir, "claim.json"));
  if (claim.schema !== RECORD_SCHEMA || claim.packetId !== packetId
    || claim.packetDigest !== sha256(canonicalJson(packet)) || claim.revision !== 2
    || claim.priorStateDigest !== state.priorStateDigest
    || claim.timestamp !== state.timestamp
    || canonicalJson(claim.body) !== canonicalJson(state.body)) fail("CPP-CLAIM-READ", "Claim and state differ.");
  if (packet.request.sessionBinding === undefined) assertLive(packet, now);
  else {
    const timestamp = new Date(now).getTime();
    const claimedAt = Date.parse(claim.timestamp);
    if (!Number.isFinite(timestamp) || !Number.isFinite(claimedAt)
      || timestamp < claimedAt || timestamp > claimedAt + SESSION_REVIEW_TTL_SECONDS * 1000) {
      fail("CPP-EXPIRED", "Claimed session review completion window expired.");
    }
  }
  return { ok: true, code: "CPP-CLAIM-READ", packet, claim, state };
}
