// SPDX-License-Identifier: SUL-1.0
/**
 * Sanctioned release of a prepared or claimed Critic packet (Toolbox D60).
 *
 * A failed admit leaves a packet in the private control root that reserves its
 * review unit and has no expiry. This module moves such a packet aside with an
 * append-only audit record, frees the generic-batch reservation it holds, and
 * is idempotent. It never deletes anything: the packet directory is renamed
 * into `released/` inside the same private control root, which also takes it
 * out of the held-packet scan (that scan only reads 32-hex directory names).
 */
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";
import { readAdmittedSplit, readCriticSplitSourceReturns, settleSplitReturns } from "./critic-source-return.mjs";
import { splitChildUnusable, supersedeEarlierAttempts } from "./critic-split.mjs";

export const CRITIC_PACKET_RELEASE_AUDIT_SCHEMA = "pipeline.critic-packet-release-audit.v1";
export const CRITIC_PACKET_RELEASE_RESULT_SCHEMA = "pipeline.critic-packet-release.v1";
const PACKET_ID = /^[a-f0-9]{32}$/u;
const REASON = /^[^\\/\u0000-\u001f]{3,200}$/u;
const RELEASABLE = new Set(["prepared", "claimed"]);

export class CriticPacketReleaseError extends Error {
  constructor(code) { super(code); this.name = "CriticPacketReleaseError"; this.code = code; }
}
function fail(code) { throw new CriticPacketReleaseError(code); }

function physicalDir(path, code) {
  let stat;
  try { stat = lstatSync(path); } catch { fail(code); }
  if (stat.isSymbolicLink() || !stat.isDirectory()) fail(code);
}
function readJson(path, code) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { fail(code); }
}

/**
 * C66 CD1 (2): the usable child returns of a split packet, as `{ entryId, verdictSha256, pass, findingCount, severities }` (no finding text and no path: the returns themselves stay in the
 * parked packet directory, this is the digest-bound index of them). Usable is the closed definition of `splitChildUnusable`, settled by the shared rule. Empty for a packet that holds none
 * (an unsplit packet, no admission, no split). Never throws: what cannot be read keeps nothing, and a release is never blocked by it.
 */
function usableSplitReturns(root, packetId) {
  try {
    const dir = join(root, packetId);
    const admission = JSON.parse(readFileSync(join(dir, "session-admission.json"), "utf8"));
    const split = readAdmittedSplit(dir, admission?.splitSha256);
    if (split === undefined || split === null) return [];
    // C75 P R-1: a declared retry replaces its earlier attempt here too, the same order as the merge (settle, then supersede).
    return supersedeEarlierAttempts(settleSplitReturns(readCriticSplitSourceReturns({ controlRoot: root, packetId }), split)).items
      .filter((record) => /^[a-f0-9]{64}$/u.test(record?.verdictSha256 ?? "") && splitChildUnusable(split, record.entryId, record.verdict) === null)
      .map(({ entryId, verdictSha256, verdict }) => ({ entryId, verdictSha256, pass: verdict.pass, findingCount: verdict.findings.length, severities: verdict.findings.map(({ severity }) => severity) }));
  } catch { return []; }
}

/**
 * C66 CD1 (2): the usable returns a released packet kept, flattened to `{ packetId, ...return }`, for the packets of one spec (`specPath`) or the named `packetIds`. Read from the release audit
 * (`released/audit.jsonl`); the spec of a packet is the one its parked `packet.json` binds. Never throws.
 */
export function keptReturnsOfReleasedPackets({ controlRoot, specPath = null, packetIds = null } = {}) {
  try {
    if (typeof controlRoot !== "string" || controlRoot === "") return [];
    const releasedDir = join(resolve(controlRoot), "released");
    const auditPath = join(releasedDir, "audit.jsonl");
    if (!existsSync(auditPath)) return [];
    const kept = [];
    for (const line of readFileSync(auditPath, "utf8").split(/\r?\n/u)) {
      let rec; try { rec = JSON.parse(line); } catch { continue; }
      if (!PACKET_ID.test(rec?.packetId ?? "") || !Array.isArray(rec.keptReturns) || rec.keptReturns.length === 0) continue;
      if (packetIds !== null && !packetIds.includes(rec.packetId)) continue;
      if (specPath !== null) {
        let packet = null;
        try { packet = JSON.parse(readFileSync(join(releasedDir, rec.packetId, "packet.json"), "utf8")); } catch { continue; }
        const bound = String(packet?.request?.specPath ?? packet?.specPath ?? packet?.references?.find?.((entry) => entry?.kind === "spec")?.path ?? "").replace(/\\/gu, "/");
        if (bound !== specPath) continue;
      }
      for (const entry of rec.keptReturns) kept.push({ packetId: rec.packetId, ...entry });
    }
    return kept;
  } catch { return []; }
}

/** Release one prepared or claimed packet. Consumed (and any other) phases are refused typed. */
export function releaseCriticPacket({ controlRoot, packetId, reason, now = new Date() } = {}) {
  if (typeof controlRoot !== "string" || controlRoot.length === 0) fail("CPR-CONTROL-ROOT");
  if (!PACKET_ID.test(packetId ?? "")) fail("CPR-PACKET-ID");
  if (typeof reason !== "string" || !REASON.test(reason) || reason.includes("..") || /^[a-z]:/iu.test(reason.trim())) fail("CPR-REASON");
  const root = resolve(controlRoot);
  physicalDir(root, "CPR-CONTROL-ROOT");
  if (realpathSync(root) !== root) fail("CPR-CONTROL-ROOT");
  const releasedDir = join(root, "released");
  const packetDir = join(root, packetId);
  const parked = join(releasedDir, packetId);
  if (!existsSync(packetDir)) {
    if (existsSync(parked)) return Object.freeze({ schema: CRITIC_PACKET_RELEASE_RESULT_SCHEMA, status: "already-released", packetId });
    fail("CPR-ABSENT");
  }
  physicalDir(packetDir, "CPR-PACKET-DIR");
  const state = readJson(join(packetDir, "state.json"), "CPR-STATE");
  if (typeof state?.phase !== "string") fail("CPR-STATE");
  if (!RELEASABLE.has(state.phase)) fail("CPR-PHASE");
  if (existsSync(releasedDir)) physicalDir(releasedDir, "CPR-RELEASED-DIR");
  else {
    mkdirSync(releasedDir, { mode: 0o700 });
    if (process.platform === "win32") hardenWindowsPrivateDirectory(releasedDir);
  }
  if (existsSync(parked)) fail("CPR-ALREADY-PARKED");
  // C66 CD1 (2): usable child returns of the packet are kept as lineage: the audit names them (before the packet moves, like everything else here).
  const keptReturns = usableSplitReturns(root, packetId);
  // The audit record is durable before the packet moves; a crash in between leaves a retryable, never a silent, state.
  const record = {
    schema: CRITIC_PACKET_RELEASE_AUDIT_SCHEMA,
    packetId,
    phaseBefore: state.phase,
    reason,
    releasedAt: new Date(now).toISOString(),
    actor: "session-critic-finalizer release",
    ...(keptReturns.length === 0 ? {} : { keptReturns }),
  };
  appendFileSync(join(releasedDir, "audit.jsonl"), `${JSON.stringify(record)}\n`, { flag: "a", mode: 0o600 });
  // Free the review-unit reservation held by this packet in the same step.
  const batches = join(root, "generic-batches");
  let freed = 0;
  if (existsSync(batches)) {
    physicalDir(batches, "CPR-BATCH-DIR");
    for (const batch of readdirSync(batches)) {
      const dir = join(batches, batch);
      if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) continue;
      for (const name of readdirSync(dir).filter((n) => /-admission\.json$/u.test(n))) {
        const file = join(dir, name);
        let value; try { value = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
        if (value?.packetId !== packetId) continue;
        renameSync(file, join(dir, `released-${packetId}-${name}`));
        freed += 1;
      }
    }
  }
  renameSync(packetDir, parked);
  return Object.freeze({ schema: CRITIC_PACKET_RELEASE_RESULT_SCHEMA, status: "released", packetId, phaseBefore: state.phase, reservationsFreed: freed, ...(keptReturns.length === 0 ? {} : { keptReturns: keptReturns.length }) });
}

/**
 * C33A PR-2 (PO demand 2026-11-21: one full Critic round per candidate, then diff checks only): the first ADMITTED packet, still open (claimed)
 * or released without a verdict, other than `packetId`, whose review range is exactly `base`..`candidate`; null when there is none. Only a packet that holds a
 * session admission counts: a packet released before admission never reviewed anything.
 *
 * C50 deadlock fix: a packet already parked under `released/` never blocks (a) a correction-diff delta round (`isCorrectionDiff === true`,
 * since C33A PR-2 governs full rounds only) or (b) a re-admission whose `preflightSha256` or `splitSha256` changed after a briefing/exclusion
 * fix. An open (`claimed`) packet on the same range is ALWAYS returned so callers continue it instead of doubling it, and a released full round
 * with identical preflight/split bindings stays refused.
 */
export function admittedPacketForRange({
  controlRoot,
  base,
  candidate,
  packetId,
  courseSourceSha256 = null,
  preflightSha256 = null,
  splitSha256 = undefined,
  isCorrectionDiff = false,
}) {
  const root = resolve(controlRoot);
  const homes = [root, join(root, "released")].filter((dir) => existsSync(dir) && !lstatSync(dir).isSymbolicLink() && lstatSync(dir).isDirectory());
  for (const home of homes) {
    const isReleasedHome = home !== root;
    if (isReleasedHome && isCorrectionDiff === true) continue;
    for (const id of readdirSync(home).filter((name) => PACKET_ID.test(name) && name !== packetId).sort()) {
      const dir = join(home, id);
      if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory() || !existsSync(join(dir, "session-admission.json"))) continue;
      let packet; try { packet = JSON.parse(readFileSync(join(dir, "packet.json"), "utf8")); } catch { continue; }
      if (packet?.candidate?.base !== base || packet?.candidate?.commit !== candidate) continue;
      // A finished round (a consumed packet) is followed by a correction-diff round the course admission already enforces, or by a sanctioned
      // takeover that reviews the range again under another feature: only a round still open, or released without a verdict, counts here.
      if (!isReleasedHome) {
        let state; try { state = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")); } catch { continue; }
        if (state?.phase !== "claimed") continue;
      }
      let admission = null;
      if (courseSourceSha256 !== null || isReleasedHome) {
        try { admission = JSON.parse(readFileSync(join(dir, "session-admission.json"), "utf8")); } catch { continue; }
      }
      // A course taken over by another feature (supersede-course-takeover) reviews the same range under a new course: only the same course counts.
      if (courseSourceSha256 !== null && admission?.courseSourceSha256 !== courseSourceSha256) continue;
      if (isReleasedHome) {
        if (preflightSha256 !== null && typeof admission?.preflightSha256 === "string" && admission.preflightSha256 !== preflightSha256) continue;
        if (splitSha256 !== undefined && (admission?.splitSha256 ?? null) !== (splitSha256 ?? null)) continue;
      }
      return Object.freeze({ packetId: id, released: isReleasedHome });
    }
  }
  return null;
}

/**
 * C42 (Bank-Audit trail): list released/superseded Critic packets belonging to `featureId`
 * from `<controlRoot>/released/audit.jsonl` (sanitized, zero host paths). Never throws.
 */
export function listReleasedPacketsForFeature({ controlRoot, featureId } = {}) {
  try {
    if (typeof controlRoot !== "string" || controlRoot === "" || typeof featureId !== "string" || featureId === "") return [];
    const releasedDir = join(resolve(controlRoot), "released");
    const auditPath = join(releasedDir, "audit.jsonl");
    if (!existsSync(auditPath)) return [];
    const prefix = `specs/${featureId}/`;
    const byId = new Map();
    for (const line of readFileSync(auditPath, "utf8").split(/\r?\n/u)) {
      if (line.trim() === "") continue;
      let rec; try { rec = JSON.parse(line); } catch { continue; }
      if (!PACKET_ID.test(rec?.packetId ?? "")) continue;
      let packet = null;
      try { packet = JSON.parse(readFileSync(join(releasedDir, rec.packetId, "packet.json"), "utf8")); } catch { packet = null; }
      const specPath = String(packet?.request?.specPath ?? packet?.specPath ?? "").replace(/\\/gu, "/");
      if (specPath !== "" && !specPath.startsWith(prefix)) continue;
      if (specPath === "") continue;
      byId.set(rec.packetId, {
        packetId: rec.packetId,
        phaseBefore: typeof rec.phaseBefore === "string" ? rec.phaseBefore : null,
        reason: typeof rec.reason === "string" ? rec.reason : null,
        releasedAt: typeof rec.releasedAt === "string" ? rec.releasedAt : null,
        base: typeof packet?.candidate?.base === "string" ? packet.candidate.base : null,
        candidate: typeof packet?.candidate?.commit === "string" ? packet.candidate.commit : null,
      });
    }
    return [...byId.values()].sort((a, b) => a.packetId.localeCompare(b.packetId));
  } catch { return []; }
}
