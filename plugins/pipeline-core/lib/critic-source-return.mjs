// SPDX-License-Identifier: SUL-1.0
/**
 * G20-39 (candidate 20, AC-108): the producer and the reader of the Critic Source return record (`pipeline.session-critic-source-return.v1`).
 *
 * The record is what lets a verdict finalize as `source-issued-origin` instead of `caller-authored-fallback`
 * (scripts/session-critic-finalizer.mjs `originGate`), and the close gate (scripts/close-coordinator.mjs
 * `assertCriticIndependenceForClose`) admits that label at any rigor. It is issued by the Critic subagent's STOP hook, never by the calling agent:
 * the hook sees the stop of an agent whose runner-reported `agent_type` is the Critic, reads the verdict that agent returned
 * (`last_assistant_message`, else the child's own last SubagentHandback), and binds it to the one admitted, claimed, not yet resulted session packet of that
 * runner. Every bound value comes from the private packet and its admission (packetId, packetDigest, claimant, sessionId) or from the returned verdict
 * (verdictSha256); nothing is taken from the launching prompt or from a value the calling agent supplies. Zero or several open packets issue nothing.
 *
 * Storage: `<common-dir>/agent-pipeline/critic-packets/<packetId>/source-return.json`, mode 0600, created exclusively (a second stop never overwrites).
 * Claude and Codex issue it from the subagent STOP hook. Antigravity (G20-41) issues it from its PreToolUse hook when the Critic child sends its final
 * `send_message` to its parent (hooks/antigravity-pretool-guard.mjs recognises the child; whether a stop event fires for an Antigravity child is not
 * measured and nothing is built on it). Imports only the packet read half and the schema checker.
 */
import { closeSync, existsSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { PACKET_ID, SESSION_REVIEW_TTL_SECONDS, SPLIT_FILE, canonicalJson, currentState, packetContext, readJson, sha256 } from "./critic-packet-preflight-read.mjs";
import { attributeVerdict, criticSplitDigest, criticSplitProblem, splitChildUnusable, verdictPassContradiction } from "./critic-split.mjs";
import { validateAgainstSchema } from "./schema-lite.mjs";
import { CRITIC_DELTA_TARGETS_SCHEMA, constrainDeltaVerdictToDiffHunks } from "./critic-delta-confinement-core.mjs";

export const CRITIC_SOURCE_RETURN_SCHEMA = "pipeline.session-critic-source-return.v1";
/** G20-72: the record of one child of a split round: the nine keys of the single record plus the split digest, the entry and the child's verdict itself. */
export const CRITIC_SPLIT_SOURCE_RETURN_SCHEMA = "pipeline.session-critic-source-return-split.v1";
export const CRITIC_SOURCE_RETURN_FILE = "source-return.json";
/** C70 I (X10): the verdict of a non-split Source return, kept beside the record (mode 0600, exclusive); `verdictSha256` of the record is the digest of exactly this verdict. */
export const CRITIC_SOURCE_RETURN_VERDICT_FILE = "critic-verdict-sidecar.json";
const VERDICT_SCHEMA = JSON.parse(readFileSync(new URL("../scripts/critic-verdict.schema.json", import.meta.url), "utf8"));
const MAX_PACKETS = 4096;
const RUNNERS = new Set(["claude", "codex"]); // the runners whose subagent STOP event issues the record
const MESSAGE_RUNNERS = new Set(["antigravity"]); // the runners whose Critic child's final message to its parent issues it (G20-41)

// C21H (CGF-03): the projected Codex roles `critic` and `critic-high-risk` are both the Critic; `default` with effort overrides is not.
const CRITIC_AGENT_TYPES = new Set(["critic", "critic-high-risk"]);

const normalizedAgentType = (value) => typeof value !== "string" ? null : value.startsWith("pipeline-core:") ? value.slice("pipeline-core:".length) : value;

const FENCE_LINE = /^[ \t]*`{3,}([A-Za-z0-9_-]*)[ \t]*$/u;
/**
 * C27 (Claude greenfield 2026-11-09, F26): the body of the last JSON or plain fenced block of a message, or null. Fence lines are paired from the END. Pairing from the start, as a
 * single regular expression, let the closing line of an earlier ```js snippet in the report open a block that ran up to the verdict's own ```json line, so the verdict was never seen and
 * every re-issue of the same report failed alike. A fence line cannot occur inside a JSON verdict, because JSON has no raw newline inside a string, so the last two fence lines delimit it.
 */
function lastJsonFenceWithLang(text) {
  const lines = text.split(/\r?\n/u);
  const fences = lines.flatMap((line, index) => { const match = FENCE_LINE.exec(line); return match === null ? [] : [{ index, language: match[1] }]; });
  for (let close = fences.length - 1; close >= 1; close -= 2) {
    if (fences[close].language === "" && (fences[close - 1].language === "" || fences[close - 1].language.toLowerCase() === "json")) {
      return { body: lines.slice(fences[close - 1].index + 1, fences[close].index).join("\n"), language: fences[close - 1].language };
    }
  }
  return null;
}
function lastJsonFenceBody(text) {
  return lastJsonFenceWithLang(text)?.body ?? null;
}
const VERDICT_HEADING = /^[ \t]*#{1,6}[ \t]*Verdict JSON[ \t]*:?[ \t]*$/gimu;
/**
 * C33A (consumer round 2b, 2026-11-21: a complete review was lost and a third 80-call run loomed because its verdict stood under the heading
 * "## Verdict JSON" without a code fence and with text after it): the one balanced JSON object that starts at the first "{" after the LAST
 * such heading, or null. The scan honours JSON strings and escapes, so a brace inside a string never ends the object; the text after the
 * object is ignored. The object still has to validate against the verdict schema like any other candidate.
 */
function headedVerdictBody(text) {
  let start = -1;
  for (const match of text.matchAll(VERDICT_HEADING)) start = match.index + match[0].length;
  if (start < 0) return null;
  const open = text.indexOf("{", start);
  if (open < 0) return null;
  let depth = 0;
  let inString = false;
  for (let index = open; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === "\"") inString = false;
    } else if (char === "\"") inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && (depth -= 1) === 0) return text.slice(open, index + 1);
  }
  return null;
}
function unclosedVerdictCandidate(text) {
  const lines = text.split(/\r?\n/u);
  const fences = lines.flatMap((line, index) => { const match = FENCE_LINE.exec(line); return match === null ? [] : [{ index, language: match[1] }]; });
  if (fences.length > 0) {
    const last = fences[fences.length - 1];
    const tail = lines.slice(last.index + 1).join("\n");
    if (last.language.toLowerCase() === "json" || (last.language === "" && /"(?:findings|pass|verdict)"/u.test(tail))) return tail;
  }
  let start = -1;
  for (const match of text.matchAll(VERDICT_HEADING)) start = match.index + match[0].length;
  if (start >= 0) {
    const open = text.indexOf("{", start);
    if (open >= 0) return text.slice(open);
  }
  return null;
}
/**
 * The verdict a Critic returned: its whole message, else the content of the LAST JSON or plain fenced block, else (C33A) the one JSON object
 * under the last "## Verdict JSON" heading, as a schema-shaped object; otherwise null.
 */
export function extractCriticVerdict(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > 4 * 1024 * 1024) return null;
  const candidates = [text.trim()];
  const body = lastJsonFenceBody(text);
  if (body !== null) candidates.push(body);
  const headed = headedVerdictBody(text);
  if (headed !== null) candidates.push(headed);
  for (const candidate of candidates) {
    let value;
    try { value = JSON.parse(candidate); } catch { continue; }
    if (value !== null && typeof value === "object" && !Array.isArray(value) && validateAgainstSchema(value, VERDICT_SCHEMA).valid) return value;
  }
  return null;
}

/**
 * PO 4A: diagnose why a Critic verdict text succeeded or failed validation (schema field errors, pass contradiction, JSON parse error, or missing).
 * Uses the same candidate extraction order as `extractCriticVerdict`.
 */
export function diagnoseCriticVerdict(text) {
  if (typeof text !== "string" || text.length === 0 || text.length > 4 * 1024 * 1024) {
    return { ok: false, code: "CSM-CHILD-MISSING", errors: [] };
  }
  const candidates = [{ raw: text.trim(), isJsonCandidate: false }];
  const fence = lastJsonFenceWithLang(text);
  if (fence !== null) {
    candidates.push({ raw: fence.body, isJsonCandidate: fence.language.toLowerCase() === "json" || /"(?:findings|pass|verdict)"/u.test(fence.body) });
  }
  const headed = headedVerdictBody(text);
  if (headed !== null) candidates.push({ raw: headed, isJsonCandidate: true });
  let contradictionError = null;
  let schemaErrors = null;
  let parseError = null;
  for (const { raw, isJsonCandidate } of candidates) {
    let value;
    try { value = JSON.parse(raw); } catch (err) {
      if (isJsonCandidate && parseError === null) parseError = err.message;
      continue;
    }
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const schemaResult = validateAgainstSchema(value, VERDICT_SCHEMA);
      if (schemaResult.valid) {
        const contradiction = verdictPassContradiction(value);
        if (contradiction === null) return { ok: true, verdict: value };
        if (contradictionError === null) contradictionError = String(contradiction);
      } else if (schemaErrors === null) {
        schemaErrors = schemaResult.errors.slice(0, 6);
      }
    }
  }
  if (contradictionError !== null) return { ok: false, code: "CSM-CHILD-INVALID", errors: [contradictionError] };
  if (schemaErrors !== null) return { ok: false, code: "CSM-CHILD-INVALID", errors: schemaErrors };
  if (parseError !== null) return { ok: false, code: "CSM-CHILD-INVALID", errors: [`JSON parse error: ${parseError}`] };
  const unclosed = unclosedVerdictCandidate(text);
  if (unclosed !== null) {
    try { JSON.parse(unclosed); } catch (err) {
      return { ok: false, code: "CSM-CHILD-INVALID", errors: [`JSON parse error: ${err.message}`] };
    }
  }
  return { ok: false, code: "CSM-CHILD-MISSING", errors: [] };
}

/** Packets of this runner that are claimed, admitted, within the review window and carry no result: the only ones a Critic stop can answer. */
function openAdmittedPackets(controlRoot, runner, nowMs) {
  const open = [];
  const names = readdirSync(controlRoot);
  if (names.length > MAX_PACKETS) return null;
  for (const packetId of names.filter((name) => PACKET_ID.test(name))) {
    try {
      const { packetDir, packet } = packetContext(controlRoot, packetId, { allowLegacyPreAssurance: true });
      const state = currentState(packetDir, packet);
      const binding = packet.request?.sessionBinding;
      if (state.phase !== "claimed" || state.revision !== 2 || binding === undefined || packet.route?.runner !== runner) continue;
      const packetDigest = sha256(canonicalJson(packet));
      const admission = readJson(join(packetDir, "session-admission.json"), "CPP-SESSION-ADMISSION");
      const claim = readJson(join(packetDir, "claim.json"), "CPP-CLAIM-READ");
      const claimedAtMs = Date.parse(claim?.timestamp);
      if (admission?.packetId !== packetId || admission.packetDigest !== packetDigest || admission.sessionId !== binding.sessionId
        || claim?.packetDigest !== packetDigest || !Number.isFinite(claimedAtMs)
        || nowMs < claimedAtMs || nowMs > claimedAtMs + SESSION_REVIEW_TTL_SECONDS * 1000) continue;
      // G20-72: a split packet stays open for every child; only a packet WITHOUT a split is closed by its one record.
      const split = admission.splitSha256 === undefined ? null : readAdmittedSplit(packetDir, admission.splitSha256);
      if (split === undefined) continue;
      if (split === null && existsSync(join(packetDir, CRITIC_SOURCE_RETURN_FILE))) { open.push({ packetId, issued: true }); continue; }
      open.push({ packetId, packetDir, packetDigest, sessionId: binding.sessionId, claimant: { runner: packet.route.runner, adapter: packet.route.adapter },
        issuedAtMs: nowMs, expiresAtMs: claimedAtMs + SESSION_REVIEW_TTL_SECONDS * 1000, split });
    } catch { /* an unreadable or foreign entry is never a match */ }
  }
  return open;
}

/**
 * Issue the Source return record for a Critic subagent stop, or answer why none was issued. Never throws, never blocks the stop.
 * @param {{ commonDir: string, runner: "claude"|"codex", input: object, nowMs?: number, readHandbackFn?: (input: object) => ({ok: boolean, message?: string}) }} request
 */
export function issueCriticSourceReturn({ commonDir, runner, input, nowMs = Date.now(), readHandbackFn = null } = {}) {
  try {
    if (!RUNNERS.has(runner) || input?.hook_event_name !== "SubagentStop") return { status: "not-applicable" };
    if (!CRITIC_AGENT_TYPES.has(normalizedAgentType(input.agent_type))) {
      noteOtherAgentVerdict({ commonDir, runner, nowMs, input });
      return { status: "not-applicable" };
    }
    if (typeof commonDir !== "string" || commonDir === "") return { status: "unavailable" };
    let verdict = extractCriticVerdict(input.last_assistant_message);
    // C27: the text the verdict was looked for in is the text a problem is reported about. A child that ended with a hand-back has no useful last message of its own.
    let returned = input.last_assistant_message;
    if (verdict === null && typeof readHandbackFn === "function") {
      const handback = readHandbackFn(input);
      if (handback?.ok === true) { verdict = extractCriticVerdict(handback.message); returned = handback.message; }
    }
    const child = childDigest(input.agent_id);
    const result = issueForVerdict({ commonDir, runner, verdict, nowMs, child });
    noteReturnProblem({ commonDir, runner, nowMs, child, result, text: returned });
    writeStopNote({ commonDir, runner, nowMs, agentType: input.agent_type, status: result.status,
      reason: result.status === "no-verdict" ? verdictProblemText(returned) : result.status === "contradictory-verdict" ? `its verdict contradicts its own pass: true (${result.reason})` : null });
    return result;
  } catch { return { status: "unavailable" }; }
}

// C32 (Codex greenfield report, candidate 31 run: the Critic stops produced no Source return and the cause could not be told afterwards): the last Critic stop the
// hook saw is written down as a fixed small note next to the packets, so the close can say why no record was issued. It is a diagnostic only and never fails or
// changes a stop: `<common-dir>/agent-pipeline/critic-packets/last-critic-stop.json`, mode 0600, overwritten by the next stop, written only where the packet directory exists.
export const CRITIC_STOP_NOTE_FILE = "last-critic-stop.json";
const cleanAgentType = (value) => (typeof value === "string" ? value.replace(/[^A-Za-z0-9:_.-]/gu, "?").slice(0, 40) : null);

function writeStopNote({ commonDir, runner, nowMs, agentType, status, reason = null }) {
  try {
    if (typeof commonDir !== "string" || commonDir === "") return;
    const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
    if (!existsSync(controlRoot)) return;
    writeFileSync(join(controlRoot, CRITIC_STOP_NOTE_FILE), canonicalJson({ runner, atMs: nowMs, agentType: cleanAgentType(agentType), status: String(status).slice(0, 40), reason: reason === null ? null : String(reason).slice(0, 400) }), { mode: 0o600 });
  } catch { /* a diagnostic never fails the stop */ }
}

/** A subagent that is no Critic type but returned a schema-shaped Critic verdict: the usual cause of a missing Source return on a runner that spawns every role as `default`. */
function noteOtherAgentVerdict({ commonDir, runner, nowMs, input }) {
  try {
    const text = input.last_assistant_message;
    if (typeof text !== "string" || text.length > 400_000 || !text.includes("{") || extractCriticVerdict(text) === null) return;
    writeStopNote({ commonDir, runner, nowMs, agentType: input.agent_type ?? "none", status: "verdict-under-other-agent-type",
      reason: `a subagent of type ${cleanAgentType(input.agent_type ?? "none")} returned a Critic verdict, but only the agent types ${[...CRITIC_AGENT_TYPES].join(" and ")} issue the Source return` });
  } catch { /* a diagnostic never fails the stop */ }
}

/** The last Critic stop note of this repository, or null. */
export function readCriticStopNote({ controlRoot } = {}) {
  try {
    if (typeof controlRoot !== "string") return null;
    const note = JSON.parse(readFileSync(join(controlRoot, CRITIC_STOP_NOTE_FILE), "utf8"));
    return note !== null && typeof note === "object" && Number.isSafeInteger(note.atMs) && typeof note.status === "string" ? note : null;
  } catch { return null; }
}

/** One sentence for a close or merge refusal: what the hook saw at the last Critic stop. Pure. */
export function describeCriticStopNote(note) {
  if (note === null || typeof note !== "object") {
    return " The stop hook recorded no Critic subagent stop in this repository: it did not fire for the Critic, or the Critic ran under an agent type it does not recognise and returned no verdict.";
  }
  return ` The last Critic subagent stop the hook saw (${new Date(note.atMs).toISOString()}, ${note.runner ?? "unknown runner"}, agent type ${note.agentType ?? "none"}) ended as ${note.status}${typeof note.reason === "string" && note.reason !== "" ? `: ${note.reason}` : ""}.`;
}

/** In words, why a Critic's final message holds no verdict that can be recorded. */
function verdictProblemText(text) {
  if (typeof text !== "string" || text.trim() === "") return "its final message was empty";
  const body = lastJsonFenceBody(text);
  let value;
  try { value = JSON.parse(body ?? text.trim()); }
  catch { return body !== null ? "the last fenced JSON block of its final message is not valid JSON" : "its final message does not end in a fenced JSON verdict"; }
  const { errors } = validateAgainstSchema(value, VERDICT_SCHEMA);
  return errors.length > 0 ? `its verdict does not match the verdict schema (${errors.slice(0, 3).join("; ")})` : "its final message holds no verdict";
}

const returnProblemFile = (child) => `return-problem-${child ?? "unknown"}.json`;
/**
 * C23 (Claude greenfield 2026-11-09: a split entry stayed without a record, the merge could only say it was missing and the agent resumed that Critic twice in the dark). The reason a return
 * left no record goes to the private packet directory, because a stop hook's own output never reaches the calling agent; the merge prints it. A later good return of that child clears it.
 * Best effort: it never changes what the stop did.
 */
function noteReturnProblem({ commonDir, runner, nowMs, child, result, text }) {
  try {
    const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
    if (result.status === "issued") {
      if (child !== null && typeof result.packetId === "string") rmSync(join(controlRoot, result.packetId, returnProblemFile(child)), { force: true });
      return;
    }
    const reason = result.status === "no-verdict" ? verdictProblemText(text)
      : result.status === "contradictory-verdict" ? `its verdict contradicts its own pass: true (${result.reason})`
        : result.status === "unattributed" ? `its verdict names no split entry: trajectory_evidence must begin with one of ${result.entries.join(", ")}`
          : null;
    if (reason === null || !existsSync(controlRoot)) return;
    const open = openAdmittedPackets(controlRoot, runner, nowMs);
    if (open === null || open.length !== 1 || !open[0].split) return;
    writeFileSync(join(open[0].packetDir, returnProblemFile(child)), canonicalJson({ reason: reason.slice(0, 800), atMs: nowMs }), { mode: 0o600 });
  } catch { /* a diagnostic never fails the stop */ }
}

/** C23: why Critics of this split packet returned without a record, newest first; [] when none did. */
export function readCriticReturnProblems({ controlRoot, packetId } = {}) {
  try {
    if (typeof controlRoot !== "string" || !PACKET_ID.test(packetId ?? "")) return [];
    const dir = join(controlRoot, packetId);
    return readdirSync(dir).filter((name) => /^return-problem-(?:[a-f0-9]{64}|unknown)\.json$/u.test(name))
      .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8"))).sort((left, right) => right.atMs - left.atMs).map((problem) => String(problem.reason));
  } catch { return []; }
}

/** CGR-09: the identity of the returning child as a digest (never the raw id), or null when the runner reports none. */
const childDigest = (id) => (typeof id === "string" && id !== "" && id.length <= 200 ? sha256(id) : null);

/**
 * CGR-09: the split records that count for the round. A child that was RESUMED (same recorded child identity) and returned again is a resumption, not a second run: its
 * later return stands for its entry (the later issuedAtMs). Two different children, a child whose identity is not recorded, or equal timestamps stay duplicates, so the
 * caller still refuses verdict shopping (SCF-SPLIT-DUPLICATE-ENTRY, CSM-CHILD-DUPLICATE). Pure. With the admitted `split` as the second argument (C33-T29) a fresh Critic's later
 * return also replaces earlier UNUSABLE returns of its entry (`replaceUnusableReturns`); without it nothing but the resumption above is settled.
 */
export function settleSplitReturns(records, split = null) {
  const byEntry = new Map();
  for (const record of records) {
    const key = typeof record?.entryId === "string" ? record.entryId : null;
    byEntry.set(key, [...(byEntry.get(key) ?? []), record]);
  }
  const settled = [];
  for (const [key, list] of byEntry) {
    const child = list[0]?.childSha256;
    const resumed = key !== null && list.length > 1 && typeof child === "string" && list.every((record) => record.childSha256 === child)
      && list.every((record) => Number.isSafeInteger(record.issuedAtMs)) && new Set(list.map((record) => record.issuedAtMs)).size === list.length;
    if (resumed) settled.push(list.reduce((latest, record) => (record.issuedAtMs > latest.issuedAtMs ? record : latest)));
    else settled.push(...(split !== null && key !== null && list.length > 1 ? replaceUnusableReturns(split, key, list) : list));
  }
  return settled;
}

/**
 * C33-T29: a fresh Critic's return replaces the earlier returns of its entry ONLY when every earlier one is unusable by the closed definition (`splitChildUnusable`), the fresh one is
 * itself usable, comes from a child identity none of the earlier ones came from, and was issued later; every record needs a recorded child identity and its own `issuedAtMs`, otherwise
 * the list is returned unchanged (the shopping ban: the merge and the finalizer then refuse the duplicate). A later return that is unusable too replaces nothing: the earliest
 * unusable return stays alone, so the entry is refused as unusable (with the fresh-Critic route), not as a duplicate. The unusable returns are never read as a verdict. Pure.
 */
function replaceUnusableReturns(split, entryId, list) {
  const identified = list.every((record) => typeof record?.childSha256 === "string" && Number.isSafeInteger(record.issuedAtMs)) && new Set(list.map((record) => record.issuedAtMs)).size === list.length;
  if (!identified) return list;
  const ordered = [...list].sort((left, right) => left.issuedAtMs - right.issuedAtMs);
  const latest = ordered.at(-1);
  const earlier = ordered.slice(0, -1);
  if (!earlier.every((record) => splitChildUnusable(split, entryId, record.verdict) !== null)) return list;
  if (splitChildUnusable(split, entryId, latest.verdict) !== null) return [earlier[0]];
  return earlier.some((record) => record.childSha256 === latest.childSha256) ? list : [latest];
}

/**
 * G20-41: the Antigravity producer. The caller (hooks/antigravity-pretool-guard.mjs) has already recognised the Critic child's final `send_message`
 * to its parent from runner-written facts; this takes only the message text and issues the record exactly like the stop path. Never throws.
 * @param {{ commonDir: string, runner: "antigravity", text: string, nowMs?: number, child?: string, stepIdx?: number }} request
 */
export function issueCriticSourceReturnFromMessage({ commonDir, runner, text, nowMs = Date.now(), child = null, stepIdx = null } = {}) {
  try {
    if (!MESSAGE_RUNNERS.has(runner)) return { status: "not-applicable" };
    if (typeof commonDir !== "string" || commonDir === "") return { status: "unavailable" };
    const verdict = extractCriticVerdict(text);
    const contradiction = verdict === null ? null : verdictPassContradiction(verdict);
    const digest = childDigest(child);
    const result = verdict === null || contradiction !== null ? noVerdictFromMessage({ commonDir, runner, nowMs, child, stepIdx }) : issueForVerdict({ commonDir, runner, verdict, nowMs, child: digest });
    noteReturnProblem({ commonDir, runner, nowMs, child: digest, result: contradiction === null ? result : { status: "contradictory-verdict", reason: contradiction }, text });
    if (result.refuse === true) {
      const problem = contradiction !== null ? contradiction : verdictProblemText(text);
      return { ...result, problem };
    }
    return result;
  } catch { return { status: "unavailable" }; }
}

/**
 * C21B: a Critic child's message without a verdict, while exactly one admitted packet waits for that verdict, is sent back ONCE per child (`refuse: true`), because the
 * calling agent would otherwise transcribe the verdict, it would finalize as caller-authored and the close would need a PO signature. The marker sits in the private packet
 * directory, created exclusively; the hook fires twice per call, so the same step is refused again and any LATER step passes, which leaves a Critic that cannot state a verdict a way out.
 */
function noVerdictFromMessage({ commonDir, runner, nowMs, child, stepIdx }) {
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  if (typeof child !== "string" || child === "" || !existsSync(controlRoot)) return { status: "no-verdict" };
  const open = openAdmittedPackets(controlRoot, runner, nowMs);
  if (open === null || open.length !== 1 || open[0].issued === true) return { status: "no-verdict" };
  const [target] = open;
  const marker = join(target.packetDir, `verdict-requested-${sha256(child)}.json`);
  let fd;
  try { fd = openSync(marker, "wx", 0o600); }
  catch (error) {
    if (error?.code !== "EEXIST") return { status: "no-verdict", packetId: target.packetId };
    let prior = null;
    try { prior = JSON.parse(readFileSync(marker, "utf8")); } catch { prior = null; }
    return Number.isSafeInteger(stepIdx) && prior?.stepIdx === stepIdx ? { status: "no-verdict", packetId: target.packetId, refuse: true } : { status: "no-verdict", packetId: target.packetId };
  }
  try { writeSync(fd, canonicalJson({ stepIdx: Number.isSafeInteger(stepIdx) ? stepIdx : null })); } finally { closeSync(fd); }
  return { status: "no-verdict", packetId: target.packetId, refuse: true };
}

/** The shared half: bind the returned verdict to the one open admitted packet of this runner and write the record exclusively. */
function issueForVerdict({ commonDir, runner, verdict, nowMs, child = null }) {
  if (verdict === null) return { status: "no-verdict" };
  // C21B: records are exclusive and a split entry may hold only one, so a return that contradicts itself must leave none or its corrected return could never be recorded.
  const contradiction = verdictPassContradiction(verdict);
  if (contradiction !== null) return { status: "contradictory-verdict", reason: contradiction };
  const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
  if (!existsSync(controlRoot)) return { status: "no-open-packet" };
  const open = openAdmittedPackets(controlRoot, runner, nowMs);
  if (open === null) return { status: "unavailable" };
  if (open.length === 0) return { status: "no-open-packet" };
  if (open.length > 1) return { status: "ambiguous", count: open.length };
  const [target] = open;
  if (target.issued === true) return { status: "already-issued", packetId: target.packetId };
  try {
    const scopePath = join(target.packetDir, "delta-scope.json");
    if (existsSync(scopePath)) {
      const scope = JSON.parse(readFileSync(scopePath, "utf8"));
      if (scope?.schema === CRITIC_DELTA_TARGETS_SCHEMA) verdict = constrainDeltaVerdictToDiffHunks(verdict, scope).verdict;
    }
  } catch { /* fail-safe: preserve raw verdict when delta-scope is absent/unreadable */ }
  if (target.split !== null) {
    // G20-72: one record per returning child, bound to the split the admission carries and to the entry the verdict names. A verdict that names no entry issues nothing.
    const entryId = attributeVerdict(target.split, verdict);
    if (entryId === null) return { status: "unattributed", packetId: target.packetId, entries: target.split.entries.map((entry) => entry.scopeMarker) };
    const verdictSha256 = sha256(canonicalJson(verdict));
    const splitRecord = { schema: CRITIC_SPLIT_SOURCE_RETURN_SCHEMA, issuer: "source", packetId: target.packetId, packetDigest: target.packetDigest, claimant: target.claimant,
      sessionId: target.sessionId, verdictSha256, issuedAtMs: target.issuedAtMs, expiresAtMs: target.expiresAtMs, splitSha256: criticSplitDigest(target.split), entryId, verdict,
      ...(child === null ? {} : { childSha256: child }) };
    let splitFd;
    try { splitFd = openSync(join(target.packetDir, `source-return-${verdictSha256}.json`), "wx", 0o600); }
    catch (error) { if (error?.code === "EEXIST") return { status: "already-issued", packetId: target.packetId, entryId }; throw error; }
    try { writeSync(splitFd, canonicalJson(splitRecord)); } finally { closeSync(splitFd); }
    return { status: "issued", packetId: target.packetId, entryId };
  }
  const record = { schema: CRITIC_SOURCE_RETURN_SCHEMA, issuer: "source", packetId: target.packetId, packetDigest: target.packetDigest, claimant: target.claimant,
    sessionId: target.sessionId, verdictSha256: sha256(canonicalJson(verdict)), issuedAtMs: target.issuedAtMs, expiresAtMs: target.expiresAtMs };
  const fd = openSync(join(target.packetDir, CRITIC_SOURCE_RETURN_FILE), "wx", 0o600);
  try { writeSync(fd, canonicalJson(record)); } finally { closeSync(fd); }
  // C70 I (X10): the verdict whose digest the record binds is kept beside it, so a round collects it instead of the coordinator copying it by hand. The record is already issued; a sidecar that cannot be written changes nothing about it.
  try {
    const sidecarFd = openSync(join(target.packetDir, CRITIC_SOURCE_RETURN_VERDICT_FILE), "wx", 0o600);
    try { writeSync(sidecarFd, canonicalJson(verdict)); } finally { closeSync(sidecarFd); }
  } catch { /* collect refuses typed when the sidecar is missing */ }
  return { status: "issued", packetId: target.packetId };
}

/**
 * G20-72: the split object an admission bound, read from the packet (`split.json`), or null/undefined: `undefined` when the file is absent, its digest differs from the
 * admission's `splitSha256`, or it is not a split (such a packet is never a match for a stop and the finalizer refuses it).
 */
export function readAdmittedSplit(packetDir, splitSha256) {
  try {
    const split = readJson(join(packetDir, SPLIT_FILE), "SCF-SPLIT-READ");
    return criticSplitProblem(split) === null && criticSplitDigest(split) === splitSha256 ? split : undefined;
  } catch { return undefined; }
}

/** G20-72: every per-child record of a split packet exactly as stored (so a present-but-wrong record reaches the finalizer's checks), in file-name order. */
export function readCriticSplitSourceReturns({ controlRoot, packetId } = {}) {
  if (typeof controlRoot !== "string" || !PACKET_ID.test(packetId ?? "")) return [];
  const dir = join(controlRoot, packetId);
  return readdirSync(dir).filter((name) => /^source-return-[a-f0-9]{64}\.json$/u.test(name)).sort().map((name) => readJson(join(dir, name), "SCF-ORIGINAL-SOURCE-RECORD"));
}

/** The issued record of a packet exactly as stored (so a present-but-wrong record reaches the finalizer's binding check), or null when none exists. */
export function readCriticSourceReturn({ controlRoot, packetId } = {}) {
  if (typeof controlRoot !== "string" || !PACKET_ID.test(packetId ?? "")) return null;
  const path = join(controlRoot, packetId, CRITIC_SOURCE_RETURN_FILE);
  return existsSync(path) ? readJson(path, "SCF-ORIGINAL-SOURCE-RECORD") : null;
}
