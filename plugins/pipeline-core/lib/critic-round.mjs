// SPDX-License-Identifier: SUL-1.0
/**
 * C70 slice I (design T4, criterion AC-264): the library half of one Critic round, the same on every runner.
 *
 * - `readRoundState` / `writeRoundState`: the validated state file `scratch/critic-briefing/<folder>/round.json` that makes a re-run reuse its packet id.
 * - `collectRoundVerdict`: the one function that returns the verdict of a round. With a Source return record it reads the verdict kept beside the record
 *   (`critic-verdict-sidecar.json`, written by the stop hook) and re-checks its digest against the record; a split round goes through the packet-form merge; with no record
 *   at all (the Codex default route) a saved runner message is parsed by the shared extractor and the result is labelled caller-authored. A verdict is never produced
 *   as source-issued without a matching record digest.
 * - `admitOutcome`: a repeated admission of the round's own packet is not a failure.
 *
 * Pure functions over injected `fs` (state file and message file), `spawn` (the Git directory) and `mergeFn` (the packet-form merge of scripts/critic-split-merge.mjs,
 * `runCriticSplitMergeCli`; injected because a lib module never imports from scripts/). Nothing here grants anything: the finalizer re-derives every binding.
 */
import * as nodeFs from "node:fs";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKET_ID, canonicalJson, currentState, packetContext, readJson, resolveMiniDirectTaskId, sha256 } from "./critic-packet-preflight-read.mjs";
import { criticDisposition } from "./critic-skip-decision.mjs";
import { CRITIC_SOURCE_RETURN_VERDICT_FILE, extractCriticVerdict, issueCriticSourceReturn, readCriticSourceReturn, readCriticSplitSourceReturns } from "./critic-source-return.mjs";
import { criticNoRecordRoute } from "./dispatch-budget-notice.mjs";
import { releaseCriticPacket } from "./critic-packet-release.mjs";
import { moveFile } from "./session-authority-registry-part-1.mjs";
import { parseArchitectureDesign } from "./architecture-design.mjs";
import { deriveFeatureRoundOneBase } from "./close-commit-split.mjs";

export const CRITIC_ROUND_SCHEMA = "pipeline.critic-round.v1";
const RUNNERS = new Set(["claude", "codex", "antigravity"]);
const FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const STATE_KEYS = ["schema", "packetId", "requestPath", "briefings", "runner", "createdAt"];

class RoundError extends Error { constructor(code, message) { super(message); this.code = code; } }

const statePath = (root, folder) => {
  if (typeof folder !== "string" || !FOLDER.test(folder)) throw new RoundError("CRR-FOLDER", "the briefing folder must be one plain directory name; repair: pass the folder the prepare step printed");
  return join(root, "scratch", "critic-briefing", folder, "round.json");
};
function checkState(state) {
  const isText = (value) => typeof value === "string" && value !== "";
  const valid = state !== null && typeof state === "object" && !Array.isArray(state) && Object.keys(state).length === STATE_KEYS.length && STATE_KEYS.every((key) => Object.hasOwn(state, key))
    && state.schema === CRITIC_ROUND_SCHEMA && PACKET_ID.test(state.packetId) && isText(state.requestPath) && Array.isArray(state.briefings) && state.briefings.every(isText)
    && RUNNERS.has(state.runner) && isText(state.createdAt) && Number.isFinite(Date.parse(state.createdAt));
  if (!valid) throw new RoundError("CRR-ROUND-INVALID", "the round state is not a pipeline.critic-round.v1 object with exactly its six keys; repair: prepare the round again");
  return state;
}

/** The round state of a briefing folder, or null when none was written yet; refuses a state that is not exactly the closed shape. */
export function readRoundState(root, folder, { fs = nodeFs } = {}) {
  const path = statePath(root, folder);
  if (!fs.existsSync(path)) return null;
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(path, "utf8")); } catch { throw new RoundError("CRR-ROUND-INVALID", "the round state is not JSON; repair: prepare the round again"); }
  return checkState(parsed);
}

/** Writes the round state (validated first; an earlier state of the folder is replaced, because a re-run reuses its packet id). */
export function writeRoundState(root, folder, state, { fs = nodeFs } = {}) {
  const path = statePath(root, folder);
  checkState(state);
  fs.mkdirSync(join(root, "scratch", "critic-briefing", folder), { recursive: true });
  const body = `${JSON.stringify(state, null, 2)}\n`;
  // C73 G12b: a reader of a round that another prepare is rewriting never meets a half-written file (that read was CRR-ROUND-INVALID or, in prepare, a silent fresh packet id): temp file, then rename.
  if (typeof fs.renameSync !== "function") { fs.writeFileSync(path, body, { mode: 0o600 }); return path; }
  const temp = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`;
  // C73 FE1: on the real file system the rename goes through the registry's bounded EPERM/EBUSY/EACCES retry (a Windows reader or scanner holding round.json open is transient); an injected `fs` keeps its own rename.
  try { fs.writeFileSync(temp, body, { mode: 0o600 }); (fs === nodeFs ? moveFile : fs.renameSync.bind(fs))(temp, path); }
  catch (error) { try { nodeFs.rmSync(temp, { force: true }); } catch { /* the temp file may never have been created */ } throw error; }
  return path;
}

const LOCK_WAIT_MS = 20_000;
const LOCK_STALE_MS = 120_000;
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; } };
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * C73 G12b: the one-holder lock of a round folder (`scratch/critic-briefing/<folder>/round.lock`, created exclusively). A second holder waits at most `waitMs`, then is refused with CRR-ROUND-BUSY naming the running holder
 * (pid, label, age) and the wait, never a corrupt round. A lock whose process is gone, or older than `staleMs`, is taken over. @returns {{ release: () => void }}
 */
export function acquireRoundLock({ root, folder, holder = "critic-round prepare", waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS, now = Date.now, fs = nodeFs } = {}) {
  const dir = join(root, "scratch", "critic-briefing", folder);
  statePath(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  const lock = join(dir, "round.lock");
  const started = Date.now();
  const mine = JSON.stringify({ pid: process.pid, holder, since: now() });
  for (;;) {
    try { fs.writeFileSync(lock, mine, { flag: "wx", mode: 0o600 }); return { release() { try { if (fs.readFileSync(lock, "utf8") === mine) fs.rmSync(lock, { force: true }); } catch { /* already released */ } } }; }
    catch (error) { if (error?.code !== "EEXIST") throw error; }
    let raw = null, held = null;
    try { raw = fs.readFileSync(lock, "utf8"); held = JSON.parse(raw); } catch { held = null; }
    const age = typeof held?.since === "number" ? now() - held.since : 0;
    // A lock is taken over only when its holder is provably gone (its process is dead), or it is unreadable for longer than `staleMs` (never the lock of a live holder, however old).
    let mtimeAge = 0;
    try { mtimeAge = Date.now() - fs.statSync(lock).mtimeMs; } catch { mtimeAge = 0; }
    const gone = held !== null && Number.isInteger(held.pid) && held.pid !== process.pid && !pidAlive(held.pid);
    const unreadable = (held === null || !Number.isInteger(held.pid)) && mtimeAge > Math.min(staleMs, 5_000);
    if (gone || unreadable) {
      // Claim the stale lock by renaming it to a name of its own first, so two waiters never both delete: only one rename succeeds, and a lock that is not the stale one just read is put back.
      const claimed = `${lock}.stale.${process.pid}.${Date.now().toString(36)}`;
      try { fs.renameSync(lock, claimed); } catch { continue; }
      try { if (raw !== null && fs.readFileSync(claimed, "utf8") !== raw) { try { fs.renameSync(claimed, lock); continue; } catch { /* a newer lock exists: drop the claimed copy */ } } } catch { /* the claimed copy is dropped below */ }
      try { fs.rmSync(claimed, { force: true }); } catch { /* nothing left to remove */ }
      continue;
    }
    if (Date.now() - started >= waitMs) {
      throw new RoundError("CRR-ROUND-BUSY", `another prepare of the round folder ${folder} is running (pid ${held.pid}, ${String(held.holder).slice(0, 80)}, started ${Math.round(age / 1000)} s ago); waited ${Math.round((Date.now() - started) / 1000)} s; repair: run the identical command again once it has finished (it then reuses that round's packet id); a lock of a dead process is taken over by itself`);
    }
    sleepMs(100);
  }
}

const refuse = (code, message) => ({ ok: false, code, message });
const accept = (verdict, origin, callerAuthored, extra = {}) => ({ ok: true, verdict, verdictSha256: sha256(canonicalJson(verdict)), origin, callerAuthored, ...extra });

function controlRootOf(root, spawn) {
  const common = spawn("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (common?.status !== 0) return null;
  return join(resolve(root, String(common.stdout).trim()), "agent-pipeline", "critic-packets");
}

/**
 * AGY-02: true only when `packetId` is still an active round packet (`prepared` or `claimed`), or not yet created on disk (keeps in-memory tests working) / no git control dir.
 * Released, consumed, result-recorded, or unreadable packets return false so `round.json` never pins a retired packetId across rounds.
 */
export function isReusableRoundPacket({ root, packetId, spawn = spawnSync } = {}) {
  if (typeof packetId !== "string" || !PACKET_ID.test(packetId)) return false;
  try {
    const controlRoot = controlRootOf(root, spawn);
    if (controlRoot === null) return true;
    if (nodeFs.existsSync(join(controlRoot, "released", packetId))) return false;
    const packetDir = join(controlRoot, packetId);
    if (!nodeFs.existsSync(packetDir)) return true;
    const { packet } = packetContext(controlRoot, packetId, { allowLegacyPreAssurance: true });
    const state = currentState(packetDir, packet);
    return state.phase === "prepared" || state.phase === "claimed";
  } catch {
    return false;
  }
}

function fromMessageFile({ root, messageFile, fs }) {
  const target = resolve(root, messageFile);
  const inside = relative(resolve(root), target);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) return refuse("CRR-MESSAGE-UNREADABLE", "the message file must be a regular file inside the repository; repair: save the Critic's final message under scratch/");
  let text;
  try {
    const info = fs.lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_MESSAGE_BYTES) throw new Error("not a bounded regular file");
    text = fs.readFileSync(target, "utf8");
  } catch { return refuse("CRR-MESSAGE-UNREADABLE", "the message file must be a regular file of at most 4 MiB inside the repository; repair: save the Critic's final message under scratch/"); }
  const verdict = extractCriticVerdict(text);
  if (verdict === null) return refuse("CRR-MESSAGE-NO-VERDICT", "the saved message holds no verdict that satisfies the verdict schema; repair: save the Critic's complete final message, or run the Critic again");
  // No Source return exists on this route, so nothing binds this verdict to the Critic: the finalizer labels it caller-authored and the close gate decides what that admits.
  return accept(verdict, "message-file", true);
}

/**
 * The verdict of one round, or a typed refusal `{ ok: false, code, message }`; never throws for a state of the packet.
 * @param {{ root: string, round: object, messageFile?: string, mergeFn?: (argv: string[]) => {exitCode: number, stdout: string, stderr: string}, fs?: object, spawn?: Function }} request
 */
export function collectRoundVerdict({ root, round, messageFile, mergeFn, folder = null, fs = nodeFs, spawn = spawnSync } = {}) {
  const controlRoot = controlRootOf(root, spawn);
  if (controlRoot === null) return refuse("CRR-GIT-DIR", "the Git directory of the repository could not be read; repair: run from the repository root");
  const packetDir = join(controlRoot, round.packetId);
  let record;
  try { record = readCriticSourceReturn({ controlRoot, packetId: round.packetId }); } catch { return refuse("CRR-RECORD-UNREADABLE", "the Source return record of the packet is not a private, readable file; repair: let the Critic return through its stop again, or run a fresh Critic"); }
  if (record !== null) {
    if (record.packetId !== round.packetId) return refuse("CRR-RECORD-PACKET-MISMATCH", "the Source return record names another packet than this round; repair: prepare the round again");
    let verdict;
    try { verdict = readJson(join(packetDir, CRITIC_SOURCE_RETURN_VERDICT_FILE), "CRR-SIDECAR"); }
    catch {
      if (!fs.existsSync(join(packetDir, CRITIC_SOURCE_RETURN_VERDICT_FILE))) return refuse("CRR-SIDECAR-MISSING", "the packet holds a Source return but not the verdict kept beside it (a record issued before this version); repair: the record of a packet is never reissued, so release the packet and run a new round; a hand-fed verdict is never taken for a record");
      return refuse("CRR-SIDECAR-UNREADABLE", "the verdict kept beside the Source return is not a private, bounded JSON file; repair: the record of a packet is never reissued, so release the packet and run a new round");
    }
    if (sha256(canonicalJson(verdict)) !== record.verdictSha256) return refuse("CRR-VERDICT-DIGEST-MISMATCH", "the verdict kept beside the Source return does not match the digest the record binds; repair: the record of a packet is never reissued, so release the packet and run a new round");
    return accept(verdict, "source-return-sidecar", false, { packetId: round.packetId });
  }
  let children = [];
  try { children = readCriticSplitSourceReturns({ controlRoot, packetId: round.packetId }); } catch { children = []; }
  let admission = null;
  try { admission = readJson(join(packetDir, "session-admission.json"), "CRR-ADMISSION"); } catch { admission = null; }
  // A split round is told by its admission (it binds `splitSha256`), so a split packet that holds no return yet reaches the merge's own refusal instead of a hand-fed single verdict.
  if (children.length > 0 || (admission !== null && Object.hasOwn(admission, "splitSha256"))) {
    if (typeof mergeFn !== "function") return refuse("CRR-MERGE-UNAVAILABLE", "a split round needs the packet-form merge of critic-split-merge.mjs; repair: call collect through the round command");
    // The same digest rule as the single record: every child return carries the verdict it binds, and the two must agree before the merge reads them.
    if (children.some((child) => sha256(canonicalJson(child?.verdict)) !== child?.verdictSha256)) return refuse("CRR-VERDICT-DIGEST-MISMATCH", "a child Source return of the packet does not bind the verdict it carries; the record of a packet is never reissued, so release the packet and run a new round");
    const merged = mergeFn(["--root", root, "--packet", round.packetId]);
    let body = null;
    try { body = JSON.parse(merged.exitCode === 0 ? merged.stdout : merged.stderr); } catch { body = null; }
    if (merged.exitCode === 0 && body?.status === "merged" && body.verdict !== null && typeof body.verdict === "object") return accept(body.verdict, "split-merge", false, { packetId: round.packetId });
    if (merged.exitCode !== 0 && body?.status === "rejected" && typeof body.code === "string") return refuse(body.code, String(body.message ?? ""));
    return refuse("CRR-MERGE-UNREADABLE", "the packet-form merge returned no readable result; repair: run critic-split-merge.mjs --packet by hand and read its refusal");
  }
  if (typeof messageFile !== "string" || messageFile === "") return refuse("CRR-NO-RECORD", noRecordMessage(round, root, folder));
  return fromMessageFile({ root, messageFile, fs });
}

/**
 * C73 G8 (B17 rest): the ONE exact command that resumes a round, built from the round state it read: the close command of the folder whose `round.json` names `packetId` (the folder the prepare step printed).
 * `folder` names it when the caller knows it; otherwise `scratch/critic-briefing/*` is read and exactly one folder must name the packet. Null when none or several do: a path is never guessed.
 */
export function roundCloseCommand({ root, packetId, folder = null, fs = nodeFs } = {}) {
  let named = [];
  try {
    const folders = folder !== null ? [folder] : fs.readdirSync(join(root, "scratch", "critic-briefing")).filter((name) => FOLDER.test(name)).sort();
    named = folders.flatMap((name) => { try { const state = readRoundState(root, name, { fs }); return state?.packetId === packetId ? [{ name, state }] : []; } catch { return []; } });
  } catch { named = []; }
  if (named.length !== 1) return null;
  const arg = (value) => (/^[\w@%+=:,./\\-]+$/u.test(value) ? value : JSON.stringify(value));
  const script = fileURLToPath(new URL("../scripts/prepare-dispatch.mjs", import.meta.url)).replace(/\\/gu, "/");
  return `node ${arg(script)} critic-round close --root ${arg(root)} --folder ${named[0].name}${named[0].state.runner === "codex" ? " --message-file <the Critic's saved final message>" : ""}`;
}

/** C72 W2-K1: the refusal of a packet without a Source return names a route its own runner admits. Codex keeps the saved message (its default route); Claude and Antigravity never get it, because their close refuses it. C73 G8: with the exact close command of the round. */
function noRecordMessage(round, root, folder) {
  const closeLine = roundCloseCommand({ root, packetId: round.packetId, folder });
  if (round.runner === "codex") return `the packet holds no Source return (a runner whose stop hook issues none); repair: save the Critic's final message under scratch/ and pass it as the message file${closeLine === null ? " (no round state names this packet, so no exact close command can be printed: the prepare step printed it with its folder)" : `, exactly: ${closeLine};`}`;
  return `the packet holds no Source return; repair:${criticNoRecordRoute({ scriptPath: fileURLToPath(new URL("../scripts/dispatch-budget-grant.mjs", import.meta.url)), rootDir: root, closeLine })}`;
}

/**
 * C72 W2-K1 (CGB-CONFLICT): the typed release of a round's own stuck packet. C75-B R-1: it releases a packet that already holds Critic output (Source returns, child returns, captures) too; the outputs are parked with
 * the packet as evidence and counted in `keptOutputs`. The plain close without the release option still recovers an output. Never throws. @returns {{ ok: true, status: string } | { ok: false, code: string, message: string }}
 */
export function releaseRoundPacket({ root, round, spawn = spawnSync } = {}) {
  try {
    const controlRoot = controlRootOf(root, spawn);
    if (controlRoot === null) return { ok: false, code: "CRR-GIT-DIR", message: "the Git directory of the repository could not be read; repair: run from the repository root" };
    const output = readdirSync(join(controlRoot, round.packetId)).filter((name) => name === "source-return.json" || /^source-return-[a-f0-9]{64}\.json$/u.test(name) || CAPTURE_NAME.test(name));
    // C75-B R-1 (PO tile 2026-12-02): an aborted full round has ONE release route that works when outputs already exist. The release parks the whole packet, outputs included, as evidence (never deleted) and
    // reports how many it kept; it no longer refuses on them (CRR-RELEASE-HAS-OUTPUT sent the caller back to a close that was the very thing that had stopped).
    const released = releaseCriticPacket({ controlRoot, packetId: round.packetId, reason: output.length === 0 ? "round close release: the packet holds no Critic output" : `round close release: the packet holds ${output.length} Critic output file(s), kept with it as evidence` });
    return { ok: true, status: released.status, keptOutputs: output.length };
  } catch (error) { return { ok: false, code: String(error?.code ?? "CRR-RELEASE-FAILED"), message: "the packet could not be released; repair: session-critic-finalizer.mjs release, or run a new round" }; }
}

const ROUTE_FIELDS = ["routeId", "runner", "adapter", "provider", "modelTier", "effortTier"];
/**
 * C72 W2-K1 (B21): a request whose route differs from the route the packet was ADMITTED with (sealed in packet.json, never writable by the caller) is brought to the admitted values; the differences
 * are returned as `[{ field, requested, admitted }]` so the receipt can name both values. Empty when nothing differs or anything cannot be read: then nothing is written.
 */
export function reboundRequestRoute({ root, round, fs = nodeFs, spawn = spawnSync } = {}) {
  try {
    const controlRoot = controlRootOf(root, spawn);
    if (controlRoot === null) return [];
    const admitted = JSON.parse(String(fs.readFileSync(join(controlRoot, round.packetId, "packet.json"), "utf8")))?.route;
    const target = resolve(root, round.requestPath);
    const request = JSON.parse(String(fs.readFileSync(target, "utf8")));
    if (admitted === null || typeof admitted !== "object" || request?.route === null || typeof request?.route !== "object") return [];
    const differences = ROUTE_FIELDS.filter((field) => typeof admitted[field] === "string" && request.route[field] !== admitted[field]).map((field) => ({ field, requested: request.route[field] ?? null, admitted: admitted[field] }));
    if (differences.length === 0) return [];
    for (const { field, admitted: value } of differences) request.route[field] = value;
    fs.writeFileSync(target, `${JSON.stringify(request, null, 2)}\n`, "utf8");
    return differences;
  } catch { return []; }
}

// ---- C72 W2-K1 (B17): the runner-captured final message of the Critic's own stop, and its replay ----------------------------------------------------------------------------------------------
export const CRITIC_RETURN_CAPTURE_SCHEMA = "pipeline.critic-return-capture.v1";
const CAPTURE_NAME = /^critic-return-capture-[a-f0-9]{64}\.json$/u;
const CAPTURE_KEYS = ["schema", "packetId", "runner", "agentType", "agentId", "atMs", "textSha256", "text"];
const MAX_CAPTURE_BYTES = 400_000;
const CAPTURE_RUNNERS = new Set(["claude", "codex"]);
const CRITIC_TYPES = new Set(["critic", "critic-high-risk"]);
const bareType = (value) => (typeof value === "string" && value.startsWith("pipeline-core:") ? value.slice("pipeline-core:".length) : value);

/** The claimed session packets of one runner (the only ones a Critic stop can answer); the same reading as the Source-return issuer, without its time window. */
export function openPacketsOf(controlRoot, runner) {
  const open = [];
  for (const packetId of readdirSync(controlRoot).filter((name) => PACKET_ID.test(name))) {
    try {
      const { packetDir, packet } = packetContext(controlRoot, packetId, { allowLegacyPreAssurance: true });
      if (currentState(packetDir, packet).phase === "claimed" && packet.route?.runner === runner && packet.request?.sessionBinding !== undefined) open.push({ packetId, packetDir });
    } catch { /* an unreadable or foreign entry is never a match */ }
  }
  return open;
}

/**
 * The Critic's own stop kept its final message: written by the stop check (hooks/critic-verdict-stop-check.mjs) into the private packet directory of the ONE claimed packet of the runner, exclusively
 * (mode 0600), only for a Critic agent type and only when the text holds a verdict that satisfies the schema. It is the input of the recovery mode of `critic-round close` and nothing else.
 * Never throws. @returns {{ status: "captured"|"already-captured"|"not-applicable"|"no-open-packet"|"ambiguous"|"unavailable", packetId?: string }}
 */
export function captureCriticReturn({ commonDir, runner, input, text, nowMs = Date.now() } = {}) {
  try {
    if (!CAPTURE_RUNNERS.has(runner) || !CRITIC_TYPES.has(bareType(input?.agent_type)) || typeof text !== "string" || text.length > MAX_CAPTURE_BYTES || extractCriticVerdict(text) === null) return { status: "not-applicable" };
    if (typeof commonDir !== "string" || commonDir === "") return { status: "unavailable" };
    const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
    if (!nodeFs.existsSync(controlRoot)) return { status: "no-open-packet" };
    const open = openPacketsOf(controlRoot, runner);
    if (open.length === 0) return { status: "no-open-packet" };
    if (open.length > 1) return { status: "ambiguous" };
    const agentId = typeof input.agent_id === "string" && input.agent_id !== "" && input.agent_id.length <= 200 ? input.agent_id : null;
    const record = { schema: CRITIC_RETURN_CAPTURE_SCHEMA, packetId: open[0].packetId, runner, agentType: bareType(input.agent_type), agentId, atMs: nowMs, textSha256: sha256(text), text };
    const file = join(open[0].packetDir, `critic-return-capture-${sha256(canonicalJson({ agentId, text }))}.json`);
    let fd;
    try { fd = nodeFs.openSync(file, "wx", 0o600); } catch (error) { if (error?.code === "EEXIST") return { status: "already-captured", packetId: open[0].packetId }; throw error; }
    try { nodeFs.writeSync(fd, canonicalJson(record)); } finally { nodeFs.closeSync(fd); }
    return { status: "captured", packetId: open[0].packetId };
  } catch { return { status: "unavailable" }; }
}

/**
 * The recovery input of a round: every capture of the round's own packet that is private, closed-shape, bound to this packet and runner, whose text digest matches and whose text still holds a schema-valid
 * verdict is replayed through the Source-return issuer at the time of the original stop, so the record is exactly the one the stop would have issued. Nothing a caller can write is read:
 * the captures live in the private packet directory, and a verdict file or a saved message is never consulted. Never throws.
 * @returns {{ ok: true, replayed: number, statuses: string[] } | { ok: false, code: "CRR-NO-CAPTURE", message: string, replayed: 0 }}
 */
export function salvageCapturedReturn({ root, round, spawn = spawnSync } = {}) {
  const none = (why) => ({ ok: false, replayed: 0, code: "CRR-NO-CAPTURE", message: `no usable captured Critic output (${why}); a new dispatch is the last resort, and only now` });
  try {
    const controlRoot = controlRootOf(root, spawn);
    if (controlRoot === null || !CAPTURE_RUNNERS.has(round?.runner)) return none("the Git directory or the runner does not admit a capture");
    const dir = join(controlRoot, round.packetId);
    const usable = readdirSync(dir).filter((name) => CAPTURE_NAME.test(name)).sort().flatMap((name) => {
      try {
        const record = readJson(join(dir, name), "CRR-CAPTURE");
        const valid = record !== null && typeof record === "object" && CAPTURE_KEYS.every((key) => Object.hasOwn(record, key)) && Object.keys(record).length === CAPTURE_KEYS.length
          && record.schema === CRITIC_RETURN_CAPTURE_SCHEMA && record.packetId === round.packetId && record.runner === round.runner && CRITIC_TYPES.has(record.agentType)
          && Number.isSafeInteger(record.atMs) && typeof record.text === "string" && sha256(record.text) === record.textSha256 && extractCriticVerdict(record.text) !== null;
        return valid ? [record] : [];
      } catch { return []; }
    }).sort((left, right) => left.atMs - right.atMs);
    if (usable.length === 0) return none("the packet holds no private capture of the Critic's own stop that still carries a valid verdict");
    const commonDir = dirname(dirname(controlRoot));
    const statuses = usable.map((record) => issueCriticSourceReturn({ commonDir, runner: record.runner, nowMs: record.atMs,
      input: { hook_event_name: "SubagentStop", agent_type: record.agentType, ...(record.agentId === null ? {} : { agent_id: record.agentId }), last_assistant_message: record.text } }).status);
    return { ok: true, replayed: statuses.filter((status) => status === "issued").length, statuses };
  } catch { return none("the packet directory could not be read"); }
}

const ALREADY_ADMITTED = /^packet ([a-f0-9]{32})( \(released\))? already reviewed this exact range/u;
/**
 * A refusal of the admission as a round outcome. Only SCF-RANGE-ALREADY-ADMITTED naming the round's OWN, not released packet is a state, not a failure:
 * the packet is already admitted and the next step is the finalize. Every other outcome stays the refusal it was.
 * @param {string|{code: string, message?: string}} outcome the code, or the finalizer's error
 */
export function admitOutcome(outcome, round = null) {
  const code = typeof outcome === "string" ? outcome : outcome?.code;
  const message = typeof outcome?.message === "string" ? outcome.message : "";
  const named = ALREADY_ADMITTED.exec(message);
  if (code === "SCF-RANGE-ALREADY-ADMITTED" && named !== null && named[2] === undefined && round !== null && named[1] === round.packetId) {
    return { status: "already-admitted", packetId: round.packetId, next: { step: "finalize", requestPath: round.requestPath } };
  }
  return { status: "refused", code, message };
}

// ---- GF16-12: automatic derivation of critic-round prepare inputs from the active feature package ----
const FULL_HEX_40 = /^[0-9a-f]{40}$/u;
const SAFE_FEATURE_ID = /^[a-z][a-z0-9-]{0,63}$/u;
const EVIDENCE_SCHEMAS = new Set(["pipeline.verify-evidence.v0", "pipeline.critic-diagnostic-evidence.v1"]);
const SECURITY_EVIDENCE_SCHEMAS = new Set(["pipeline.security-evidence.v0", "pipeline.security-evidence.v1", "pipeline.security-evidence.v2", "pipeline.security-verdict.v2", "pipeline.security-triage-receipts.v1", "pipeline.security-triage-decisions.v1"]);
const AUTO_EVIDENCE_CAP = 8;
const SECURITY_EVIDENCE_FILE_RE = /^security-(?:scan|triage).*\.json$/u;
const EVIDENCE_ROOT_FILES = ["verify-latest.json", "full-test-suite.json"];
const DEFAULT_AGY_CRITIC_MODEL = (() => {
  try {
    const v3 = JSON.parse(nodeFs.readFileSync(new URL("../config/runner-profiles-v3.json", import.meta.url), "utf8"));
    const val = v3?.duties?.critic_normal?.antigravity?.selector?.value;
    return typeof val === "string" && val.trim() !== "" ? val.trim() : "gemini-4-neon-high";
  } catch { return "gemini-4-neon-high"; }
})();
const evidenceDocCommit = (doc) => doc?.candidate?.commit ?? doc?.input?.commit ?? doc?.candidateCommit ?? doc?.commit ?? null;
const safeReadJson = (fs, filePath) => { try { return JSON.parse(String(fs.readFileSync(filePath, "utf8"))); } catch { return null; } };

function ownedPathMatches(filePath, pattern) {
  const norm = String(filePath).replace(/\\/gu, "/"), pat = String(pattern).replace(/\\/gu, "/");
  if (pat === norm) return true;
  if (pat.endsWith("/**")) return norm.startsWith(pat.slice(0, -2));
  if (pat.endsWith("/")) return norm.startsWith(pat);
  if (!pat.includes("*")) return false;
  return new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/gu, "\\$&").replace(/\*\*/gu, ".*").replace(/\*/gu, "[^/]*")}$`, "u").test(norm);
}

function resolvePrdPath(root, featureId, state, fs) {
  for (const c of [state?.activeFeature?.planPath, state?.planSubmission?.planPath]) {
    if (typeof c === "string" && c !== "" && fs.existsSync(resolve(root, c))) return c;
  }
  if (!featureId || !fs.existsSync(join(root, "specs", featureId))) return null;
  try {
    const files = fs.readdirSync(join(root, "specs", featureId)).filter((n) => /^prd(?:[._-].*)?\.md$/iu.test(n)).sort();
    return files.length > 0 ? `specs/${featureId}/${files[0]}` : null;
  } catch { return null; }
}

function collectCandidateEvidencePaths(root, featureId, candidateCommit, fs) {
  if (!FULL_HEX_40.test(String(candidateCommit ?? ""))) return [];
  const matches = [];
  const checkFile = (relPath, allowNamedSecurity = false) => {
    const full = resolve(root, relPath);
    if (!fs.existsSync(full)) return;
    const doc = safeReadJson(fs, full);
    if (doc === null || typeof doc !== "object") return;
    const schema = typeof doc.schema === "string" ? doc.schema : "";
    const admitted = EVIDENCE_SCHEMAS.has(schema) || SECURITY_EVIDENCE_SCHEMAS.has(schema) || (allowNamedSecurity && schema !== "");
    if (admitted && evidenceDocCommit(doc) === candidateCommit) matches.push(relPath);
  };
  if (featureId && fs.existsSync(join(root, "specs", featureId, "evidence"))) {
    try {
      for (const n of fs.readdirSync(join(root, "specs", featureId, "evidence")).filter((e) => e.endsWith(".json")).sort()) checkFile(`specs/${featureId}/evidence/${n}`, SECURITY_EVIDENCE_FILE_RE.test(n));
    } catch { /* ignore */ }
  }
  for (const name of EVIDENCE_ROOT_FILES) checkFile(`evidence/${name}`);
  if (fs.existsSync(join(root, "evidence"))) {
    try {
      for (const n of fs.readdirSync(join(root, "evidence")).filter((e) => SECURITY_EVIDENCE_FILE_RE.test(e)).sort()) checkFile(`evidence/${n}`, true);
    } catch { /* ignore */ }
  }
  return [...new Set(matches)].sort().slice(0, AUTO_EVIDENCE_CAP);
}

/** GF16-12: Automatically derives missing critic-round prepare inputs from the active feature package. */
export function deriveAutoRoundInputs({ root, options = {}, runner = null, fs = nodeFs, spawn = spawnSync, resolveDeltaCandidate = null } = {}) {
  const out = { ...options };
  if (typeof root !== "string" || root === "") return out;
  const git = (args) => { try { const r = spawn("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); return r.status === 0 ? String(r.stdout ?? "").trim() : null; } catch { return null; } };
  const state = safeReadJson(fs, join(root, "project", "pipeline-state.json")) ?? safeReadJson(fs, join(root, ".claude", "pipeline-state.json"));
  const stateFeatureId = [state?.planSubmission?.featureId, state?.activeFeature?.id].find((id) => typeof id === "string" && SAFE_FEATURE_ID.test(id)) ?? null;
  if (out.spec === undefined) {
    if (typeof state?.planSubmission?.specPath === "string" && state.planSubmission.specPath !== "") out.spec = state.planSubmission.specPath;
    else if (stateFeatureId !== null && fs.existsSync(join(root, "specs", stateFeatureId, "spec.md"))) out.spec = `specs/${stateFeatureId}/spec.md`;
  }
  const featureId = (typeof out.spec === "string" ? /^(?:\.\/)?specs\/([a-z][a-z0-9-]{0,63})\//u.exec(out.spec.replace(/\\/gu, "/"))?.[1] : null) ?? stateFeatureId;
  const manifest = featureId ? safeReadJson(fs, join(root, "specs", featureId, "lifecycle.json")) : null;
  let maxRound = 0, lastLineageCommit = null;
  for (const artifact of Array.isArray(manifest?.artifacts) ? manifest.artifacts : []) {
    if (artifact?.class !== "candidate-evidence" || typeof artifact.path !== "string") continue;
    const rec = safeReadJson(fs, resolve(root, artifact.path));
    const roundNum = rec?.course?.reviewRound;
    const lineageCommit = rec?.candidate?.commit ?? rec?.candidateCommit ?? "";
    if (Number.isSafeInteger(roundNum) && roundNum >= maxRound) { maxRound = roundNum; if (FULL_HEX_40.test(String(lineageCommit))) lastLineageCommit = lineageCommit; }
  }
  if (out.candidate === undefined) {
    const head = git(["rev-parse", "HEAD"]);
    if (head !== null && FULL_HEX_40.test(head)) {
      let picked = null;
      if (maxRound >= 1 && featureId && typeof resolveDeltaCandidate === "function") {
        try { picked = resolveDeltaCandidate({ featureId, head }); } catch { picked = null; }
      }
      out.candidate = FULL_HEX_40.test(String(picked ?? "")) && picked !== lastLineageCommit ? picked : head;
    }
  }
  const nextRound = maxRound + 1;
  if (out.base === undefined) {
    if (lastLineageCommit !== null && lastLineageCommit !== out.candidate) out.base = lastLineageCommit;
    else if (FULL_HEX_40.test(String(out.candidate ?? ""))) {
      const derivedBase = featureId
        ? deriveFeatureRoundOneBase({ rootDir: root, featureId, candidate: out.candidate, runGit: (args) => { try { return spawn("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch { return null; } } })
        : null;
      if (derivedBase !== null && FULL_HEX_40.test(derivedBase) && derivedBase !== out.candidate) out.base = derivedBase;
      else { const p = git(["rev-parse", "--verify", `${out.candidate}~1^{commit}`]); if (p !== null && FULL_HEX_40.test(p)) out.base = p; }
    }
  }
  if (
    maxRound >= 1
    && out.delta === undefined
    && options.delta !== false
    && out.confirmFullRound !== true
    && lastLineageCommit !== null
    && (options.base === undefined || options.base === lastLineageCommit)
    && FULL_HEX_40.test(String(out.candidate ?? ""))
    && lastLineageCommit !== out.candidate
  ) {
    const numstat = git(["diff", "--numstat", "--no-renames", lastLineageCommit, out.candidate]);
    if (numstat !== null && numstat !== "") {
      let changedFiles = 0;
      let changedLines = 0;
      for (const line of numstat.split(/\r?\n/u)) {
        if (line === "") continue;
        const parts = line.split("\t");
        if (parts.length < 3) continue;
        changedFiles += 1;
        const added = parts[0] === "-" ? 50 : Number(parts[0]);
        const deleted = parts[1] === "-" ? 50 : Number(parts[1]);
        changedLines += (Number.isSafeInteger(added) ? added : 0) + (Number.isSafeInteger(deleted) ? deleted : 0);
      }
      if (changedFiles > 0 && changedFiles <= 18 && changedLines <= 3000) {
        out.delta = true;
        out.autoDeltaActivated = true;
      }
    }
  }
  if (out.taskId === undefined) {
    let matchedTaskId = null;
    if (fs.existsSync(join(root, "evidence")) && FULL_HEX_40.test(String(out.candidate ?? ""))) {
      try {
        const revOut = typeof out.base === "string" && out.base !== "" ? git(["rev-list", `${out.base}..${out.candidate}`]) : null;
        const rangeCommits = revOut === null ? [out.candidate] : revOut.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean);
        const commitRank = new Map(rangeCommits.map((c, idx) => [c, idx]));
        const candidates = [];
        for (const n of fs.readdirSync(join(root, "evidence")).filter((f) => /^dispatch-record-.*\.json$/u.test(f)).sort()) {
          const rec = safeReadJson(fs, join(root, "evidence", n));
          if (typeof rec?.taskId !== "string" || rec.taskId === "" || typeof rec?.candidateCommit !== "string" || !commitRank.has(rec.candidateCommit)) continue;
          if (rec?.outcome === "in-progress") continue;
          let disp = "missing";
          try { disp = criticDisposition(rec); } catch { disp = "missing"; }
          if (disp === "skipped" || disp === "evidenced") continue;
          candidates.push({ taskId: rec.taskId, required: disp === "required", rank: commitRank.get(rec.candidateCommit), name: n });
        }
        candidates.sort((a, b) => (a.required !== b.required ? (a.required ? -1 : 1) : a.rank !== b.rank ? a.rank - b.rank : a.name.localeCompare(b.name)));
        if (candidates.length > 0) matchedTaskId = candidates[0].taskId;
      } catch { /* ignore */ }
    }
    if (matchedTaskId === null) {
      matchedTaskId = resolveMiniDirectTaskId(root, { baseCommit: out.base ?? null, candidateCommit: out.candidate ?? null });
    }
    out.taskId = matchedTaskId ?? `${featureId ?? "round"}-critic-r${nextRound}`;
  }
  if ((!Array.isArray(out.evidence) || out.evidence.length === 0) && (out.label === undefined || out.label === null)) {
    const foundEvidence = collectCandidateEvidencePaths(root, featureId, out.candidate, fs);
    if (foundEvidence.length > 0) out.evidence = foundEvidence;
  }
  if (runner === "claude" || runner === "codex" || runner === "antigravity") {
    if (options.effort === undefined) {
      // PO Decision 1A (revised 2026-12-06): Claude and Antigravity R1 full review keep `high`, R2+ delta defaults to `medium`; Codex matches `critic_normal` (`medium`).
      out.effort = runner === "codex" ? "medium" : (out.delta === true ? "medium" : "high");
    }
    if (runner === "codex") out.agentType ??= "critic";
    else {
      out.routeId ??= "session-critic"; out.adapter ??= "session-functional-equivalent"; out.provider ??= runner === "antigravity" ? "google" : "anthropic";
      if (runner === "antigravity" && out.modelId === undefined) {
        const cfg = safeReadJson(fs, join(root, ".claude", "pipeline.json"));
        const configured = cfg?.duties?.critic_normal?.antigravity?.selector?.value;
        out.modelId = typeof configured === "string" && configured.trim() !== "" ? configured.trim() : DEFAULT_AGY_CRITIC_MODEL;
      }
    }
  }
  if (out.delta === true) {
    out.deltaInput ??= `scratch/critic-delta-${featureId ?? "round"}.json`;
    out.label ??= `critic-delta-${FULL_HEX_40.test(String(out.candidate ?? "")) ? out.candidate.slice(0, 12) : `r${nextRound}`}`;
    if (!Array.isArray(out.command) || out.command.length === 0) out.command = ["node", "--version"];
    const deltaAbs = resolve(root, out.deltaInput), existingDelta = fs.existsSync(deltaAbs) ? safeReadJson(fs, deltaAbs) : null;
    const prdPath = resolvePrdPath(root, featureId, state, fs);
    let modules = [];
    if (prdPath !== null) {
      const prdText = String(fs.readFileSync(resolve(root, prdPath), "utf8"));
      try { modules = parseArchitectureDesign(prdText).modules; } catch {
        const m = /^```pipeline-architecture-design\r?\n([\s\S]*?)^```\s*$/mu.exec(prdText);
        if (m !== null) { try { const parsed = JSON.parse(m[1]); if (Array.isArray(parsed?.modules)) modules = parsed.modules; } catch { modules = []; } }
      }
    }
    const diffOut = FULL_HEX_40.test(String(out.base ?? "")) && FULL_HEX_40.test(String(out.candidate ?? "")) ? git(["diff", "--name-only", out.base, out.candidate]) : null;
    const existingMap = existingDelta?.pathInvariantMap && typeof existingDelta.pathInvariantMap === "object" && !Array.isArray(existingDelta.pathInvariantMap) ? existingDelta.pathInvariantMap : {};
    const diffFiles = diffOut === null ? null : diffOut.split(/\r?\n/u).map((s) => s.trim()).filter(Boolean);
    const map = diffFiles === null ? { ...existingMap } : {};
    const evPrefix = featureId ? `specs/${featureId}/evidence/` : null;
    for (const file of diffFiles ?? []) {
      if (Array.isArray(existingMap[file]) && existingMap[file].length > 0) { map[file] = existingMap[file]; continue; }
      if (evPrefix !== null && file.startsWith(evPrefix)) map[file] = ["pipeline-evidence-artifact"];
      else { const owners = modules.filter((m) => Array.isArray(m.ownedPaths) && m.ownedPaths.some((pat) => ownedPathMatches(file, pat))).map((m) => m.id); map[file] = owners.length > 0 ? owners : [featureId ?? "feature-change"]; }
    }
    const populated = { coordinatorImpactConfirmed: typeof existingDelta?.coordinatorImpactConfirmed === "boolean" ? existingDelta.coordinatorImpactConfirmed : true, impactAmbiguous: typeof existingDelta?.impactAmbiguous === "boolean" ? existingDelta.impactAmbiguous : false, pathInvariantMap: map };
    fs.mkdirSync(dirname(deltaAbs), { recursive: true });
    fs.writeFileSync(deltaAbs, `${JSON.stringify(populated, null, 2)}\n`, "utf8");
  }
  return out;
}
export { checkOpenFindingsAgainstReport, designReviewReportLines, designReviewReportSections } from "./design-review-report-sections.mjs";
