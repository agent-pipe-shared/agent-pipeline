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
import { isAbsolute, join, relative, resolve } from "node:path";
import { PACKET_ID, canonicalJson, readJson, sha256 } from "./critic-packet-preflight-read.mjs";
import { CRITIC_SOURCE_RETURN_VERDICT_FILE, extractCriticVerdict, readCriticSourceReturn, readCriticSplitSourceReturns } from "./critic-source-return.mjs";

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
  fs.writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  return path;
}

const refuse = (code, message) => ({ ok: false, code, message });
const accept = (verdict, origin, callerAuthored, extra = {}) => ({ ok: true, verdict, verdictSha256: sha256(canonicalJson(verdict)), origin, callerAuthored, ...extra });

function controlRootOf(root, spawn) {
  const common = spawn("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (common.status !== 0) return null;
  return join(resolve(root, String(common.stdout).trim()), "agent-pipeline", "critic-packets");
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
export function collectRoundVerdict({ root, round, messageFile, mergeFn, fs = nodeFs, spawn = spawnSync } = {}) {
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
  if (typeof messageFile !== "string" || messageFile === "") return refuse("CRR-NO-RECORD", "the packet holds no Source return (a runner whose stop hook issues none); repair: save the Critic's final message under scratch/ and pass it as the message file");
  return fromMessageFile({ root, messageFile, fs });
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
