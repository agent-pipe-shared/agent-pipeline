// SPDX-License-Identifier: SUL-1.0
// Guard module "po-commands" (layer 4), split out of guard-lifecycle-ready.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { isAllowedPassiveReadTarget, PASSIVE_READ_CREDENTIAL_ROOTS } from "../passive-read-policy.mjs";
import { HUMAN_PO_SIGNING_COMMANDS } from "../po-human-approval-commands-core.mjs";
import { isBoundedReadOnlyPipeline, parseGuardCommand } from "../guard-command-grammar-core.mjs";
import { BOUNDED_PIPELINE_ADDITIONAL_ROOTS, CLAUDE_BASH_SHELL_DIALECT_PLATFORM, PIPELINE_STATE_SCRIPT, PO_APPROVAL_GATE_SCRIPT, PO_HUMAN_APPROVAL_SCRIPT, PROOF_WAIT_SCRIPT } from "./constants.mjs";
import { isProofSubjectSha256, normalizeProofReference, observeProofFile, proofReferenceKind, proofReferenceProblem } from "../signed-proof-wait.mjs";
import { commandPath, isShellExternalPathToken, pathInside, pipelineSourceRoot } from "./path-containment.mjs";
import { isBoundedCatPipeline, isBoundedGitPipeline, isBoundedGrepPipeline, isBoundedReadOnlyAndChain, isNullDeviceOutputRedirect, isReadOnlyDiagnosticCommand, isReadOnlyDiagnosticCommandWithTrailingStderrRedirect, isRejectedReadFamilyCommand, simpleWords } from "./shell-grammar.mjs";
import { isReadOnlyGitVerbCommand } from "./shell-grammar-core-1.mjs";import { verdict } from "./verdict.mjs";
import { sameNativePath } from "../path-spelling.mjs";
import { hasExternalOutputRedirect, isNullDeviceStderrRedirect, isOutsideRootBoundedDiagnosticRead, isOutsideRootSingleCommandRead } from "./read-scope.mjs";

// Signing parity (AC-262): one shared source for the "who acts next" sentences, so the Codex and
// Antigravity adapters print the same words the refusal below does. Text only; no decision uses them.
export const WHO_ACTS_NEXT_EXTERNAL_OPERATOR = "Who acts next: an attended person outside this session carries out the exact action named in this route; the agent prepares everything else itself and hands over only that sign-off.";
export const WHO_ACTS_NEXT_AUTHOR_REPAIR = "Who acts next: the agent has prepared this request and runs every preparation step itself; only the person's confirmation is theirs.";

export function externalPoSigningOnly() {
  return verdict(
    2,
    "EXTERNAL ACTION REQUIRED (guard-lifecycle-ready, plugin pipeline-core): "
      + "PO setup and approve are human-terminal actions; the agent may prepare and verify only public request/proof artifacts; "
      + "hand the exact command to the PO and run its preparation steps yourself.\n",
  );
}

// C20 separator sweep: the script word and `--repo-root` are compared through the shared native-path equivalence
// (lib/path-spelling.mjs: exact on Linux; separator / drive-letter case / MSYS on win32; NFC and measured case on darwin).
// For the human-signing detection below this makes the protection catch every spelling, not only the canonical one.
function poApprovalArgs(command, root, scriptPath, options = {}) {
  const words = simpleWords(command, root, options);
  if (!words || words.length < 3) return null;
  if (!sameNativePath(words[1], scriptPath) && !sameNativePath(resolve(root, words[1]), scriptPath)) return null;
  return words.slice(2).map((value) => (sameNativePath(value, root) ? root : value));
}

function externalApprovalDirectory(args, root, index) {
  return args[index] === "--directory"
    && typeof args[index + 1] === "string"
    && isAbsolute(args[index + 1])
    && !pathInside(root, resolve(args[index + 1]));
}

/**
 * Preparation and verification handle public, candidate-bound artifacts only.
 * They are agent work.  Setup and signing remain excluded below because they
 * can access the human's private key or terminal passphrase prompt.
 */
export function isAgentPoPublicCommand(command, root) {
  const args = poApprovalArgs(command, root, PO_APPROVAL_GATE_SCRIPT);
  if (!args) return false;
  const feature = (index) => args[index] === "--feature-id" && ["cyb-4", "cyb-5"].includes(args[index + 1]);
  if (["prepare-all", "verify-all"].includes(args[0])) {
    return args[1] === "--repo-root" && args[2] === root
      && externalApprovalDirectory(args, root, 3) && args.length === 5;
  }
  if (["prepare", "verify"].includes(args[0])
    && args[1] === "--repo-root" && args[2] === root
    && externalApprovalDirectory(args, root, 3)) {
    return args.length === 5 || (feature(5) && args.length === 7);
  }
  // Candidate 29 (Codex greenfield run 3, C5): `verify-critical` is the public readback of a prepared critical-action
  // request and its proof, exactly like `verify`; it writes nothing (only setup/prepare/approve write). It was refused
  // as GUARD-CROSS-REPO-MUTATION with a signature override offered for a read. Same exact shape as `verify`, plus the
  // one `--kind <word>` pair the script requires; the script itself validates the kind vocabulary.
  if (args[0] === "verify-critical"
    && args[1] === "--repo-root" && args[2] === root
    && externalApprovalDirectory(args, root, 3)
    && args[5] === "--kind" && /^[a-z][a-z-]{0,63}$/u.test(args[6] ?? "")) {
    return args.length === 7;
  }
  return false;
}

// The CLI owns the human-signing subset.  Prepare/verify commands remain agent work;
// importing the semantic list prevents this guard from silently drifting when the
// CLI adds another attended signing action.
export function isHumanPoSigningCommand(command, root) {
  const args = poApprovalArgs(command, root, PO_HUMAN_APPROVAL_SCRIPT);
  return args !== null && HUMAN_PO_SIGNING_COMMANDS.includes(args[0]);
}

export function isHumanPoProfileChangeCommand(command, root) {
  const args = poApprovalArgs(command, root, PIPELINE_STATE_SCRIPT);
  return args?.[0] === "po-authority-acknowledge-apply"
    && args.slice(1).some(value => value.startsWith("--profile") || value.startsWith("--reason"));
}

const PROOF_WAIT_TRANSCRIPT_TAIL_BYTES = 512 * 1024;
const KEY_DIRECTORY_PROOF_NAME = /^proof-([a-f0-9]{64})\.json$/u;
const CRITICAL_PROOF_KIND = /^critical-([a-z0-9-]+)-proof-/u;

function parseProofWaitCommandTarget(command, root, toolName) {
  if (typeof command !== "string") return null;
  const body = toolName === "PowerShell" ? command.replace(/^\s*&\s+/u, "") : command;
  // PowerShell reads a backslash literally on every host; the POSIX dialect would drop it from `scratch\x-proof-1.json` (C72 W1-E1).
  const args = poApprovalArgs(body, root, PROOF_WAIT_SCRIPT, toolName === "PowerShell" ? { platform: "win32" } : {});
  if (!args || (args.length === 1 && (args[0] === "--help" || args[0] === "-h"))) return null;
  let proofPath = null;
  let subjectSha256 = null;
  let hasRoot = false;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--proof" && typeof args[index + 1] === "string") { proofPath = args[++index]; continue; }
    if (args[index] === "--subject" && typeof args[index + 1] === "string") { subjectSha256 = args[++index]; continue; }
    if (args[index] === "--root" && typeof args[index + 1] === "string") { hasRoot = true; index += 1; }
  }
  // C72 W1-E1 (B10, Windows): a backslash is a separator, so a Windows proof path is judged like its forward-slash spelling instead of being skipped silently.
  if (proofPath !== null) proofPath = normalizeProofReference(proofPath);
  if (proofPath === null) return null;
  if (subjectSha256 !== null && !isProofSubjectSha256(subjectSha256)) return null;
  // A --proof value that is no proof reference is no longer skipped: the POSIX dialect drops the backslash of a Windows path, so the shell would hand the script a spelling this guard never judged (refused below, with the reason named).
  return { proofPath, subjectSha256, hasRoot, problem: proofReferenceProblem(proofPath) };
}

function readTranscriptTailUtf8(filePath) {
  let fd;
  try {
    fd = openSync(filePath, "r");
    const size = fstatSync(fd).size;
    if (size <= 0) return "";
    const offset = Math.max(0, size - PROOF_WAIT_TRANSCRIPT_TAIL_BYTES);
    const length = size - offset;
    const buf = Buffer.allocUnsafe(length);
    const bytesRead = readSync(fd, buf, 0, length, offset);
    const raw = buf.subarray(0, bytesRead).toString("utf8");
    if (offset === 0) return raw;
    const firstNewline = raw.indexOf("\n");
    return firstNewline < 0 ? "" : raw.slice(firstNewline + 1);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
  }
}

function searchableAssistantText(raw) {
  const vars = new Map();
  for (const line of raw.split(/\r?\n/u)) {
    let match = /^\s*([A-Z][A-Z0-9_]*)='(.*)'\s*$/u.exec(line);
    if (match) { vars.set(`posix:${match[1]}`, match[2].replaceAll("'\\''", "'")); continue; }
    match = /^\s*([A-Z][A-Z0-9_]*)=\$\{([A-Z][A-Z0-9_]*)\}'(.*)'\s*$/u.exec(line);
    if (match && match[1] === match[2]) { vars.set(`posix:${match[1]}`, (vars.get(`posix:${match[1]}`) ?? "") + match[3].replaceAll("'\\''", "'")); continue; }
    match = /^\s*\$([A-Z][A-Z0-9_]*)\s*=\s*'(.*)'\s*$/u.exec(line);
    if (match) { vars.set(`ps:${match[1]}`, match[2].replaceAll("''", "'")); continue; }
    match = /^\s*\$([A-Z][A-Z0-9_]*)\s*\+=\s*'(.*)'\s*$/u.exec(line);
    if (match) { vars.set(`ps:${match[1]}`, (vars.get(`ps:${match[1]}`) ?? "") + match[2].replaceAll("''", "'")); continue; }
    match = /^\s*set\s+"([A-Z][A-Z0-9_]*)=%([A-Z][A-Z0-9_]*)%(.*)"\s*$/iu.exec(line);
    if (match && match[1].toUpperCase() === match[2].toUpperCase()) { const key = `cmd:${match[1].toUpperCase()}`; vars.set(key, (vars.get(key) ?? "") + match[3]); continue; }
    match = /^\s*set\s+"([A-Z][A-Z0-9_]*)=(.*)"\s*$/iu.exec(line);
    if (match) { vars.set(`cmd:${match[1].toUpperCase()}`, match[2]); continue; }
  }
  const joined = raw.replace(/\\\r?\n\s*/gu, " ");
  return vars.size === 0 ? joined : `${joined}\n${[...vars.values()].join("\n")}`;
}

// C70 Z (T1 S3; ADR-0056 addendum 2026-11-28): the merged acceptance-and-push signature is a product acceptance first, so a visible message must carry the TEST LIST as well as the signing command before the wait may start.
// The tokens are language-independent facts of the signed request beside the proof (the README start path, every acceptance-criterion id) plus the purpose sentence of the request's language; the card text is pinned equal
// to lib/critical-action-approval-card.mjs by a case. An unreadable request asks for the command alone (the request was just written beside the proof).
const MERGED_PROOF_PREFIX = "acceptance-push-proof-";
const MERGED_PURPOSE_PATTERN = Object.freeze({ en: /I tested this result and accept it, and it may be pushed/u, de: /Ich habe dieses Ergebnis getestet und nehme es ab, und es darf gepusht werden/u });
function mergedTestListTokens(root, proofPath) {
  const name = basename(proofPath);
  if (!name.startsWith(MERGED_PROOF_PREFIX)) return null;
  try {
    const bytes = readFileSync(join(root, "scratch", name.replace("proof-", "request-")), "utf8");
    const request = JSON.parse(bytes); const acceptance = request?.subject?.acceptance;
    if (request?.schema !== "pipeline.feature-acceptance-push-request.v1" || typeof acceptance?.start?.path !== "string" || !Array.isArray(acceptance?.criteria?.ids)) return { merged: true, start: null, ids: [], purpose: null };
    return { merged: true, start: acceptance.start.path, ids: acceptance.criteria.ids.filter((id) => typeof id === "string"), purpose: MERGED_PURPOSE_PATTERN[request.language] ?? null };
  } catch { return { merged: true, start: null, ids: [], purpose: null }; }
}
const testListShown = (text, tokens) => tokens === null
  || (text.includes(tokens.start ?? "") && tokens.ids.every((id) => text.includes(id)) && (tokens.purpose === null || tokens.purpose.test(text.replace(/\s+/gu, " "))));

function assistantTextShowsSigningCommand(text, proofPath, tokens = null) {
  const haystack = searchableAssistantText(text);
  if (!haystack.includes("po-human-approval.mjs")) return false;
  if (tokens !== null && !testListShown(haystack, tokens)) return false;
  const kind = proofReferenceKind(proofPath);
  const name = basename(proofPath);
  if (kind === "key-directory") {
    const intentSha256 = KEY_DIRECTORY_PROOF_NAME.exec(name)?.[1] ?? null;
    return intentSha256 !== null && /\bsign-intent\b/u.test(haystack) && haystack.includes(intentSha256);
  }
  if (name.startsWith("critical-")) {
    if (!/\b(?:authorize-critical|approve-critical)\b/u.test(haystack)) return false;
    const criticalKind = CRITICAL_PROOF_KIND.exec(name)?.[1] ?? null;
    return criticalKind === null || haystack.includes(criticalKind);
  }
  if (!/\bsign-intent\b/u.test(haystack)) return false;
  const siblingRequest = siblingRequestName(name);
  return (siblingRequest !== null && haystack.includes(siblingRequest)) || haystack.includes(name);
}

function siblingRequestName(name) {
  return name.includes("proof-")
    ? name.replace("proof-", "request-")
    : (name.endsWith("-proof.json") ? name.replace(/-proof\.json$/u, "-request.json") : null);
}

// The token assistantTextShowsSigningCommand looked for, said in words so a refusal names what was missing (C66 F13).
function signingTokenLookedFor(proofPath) {
  const name = basename(proofPath);
  if (proofReferenceKind(proofPath) === "key-directory") {
    return `a sign-intent command naming the intent digest ${KEY_DIRECTORY_PROOF_NAME.exec(name)?.[1] ?? name}`;
  }
  if (name.startsWith("critical-")) {
    return `an authorize-critical or approve-critical command naming the kind "${CRITICAL_PROOF_KIND.exec(name)?.[1] ?? name}"`;
  }
  return `a sign-intent command naming the request ${siblingRequestName(name) ?? name} (or ${name})`;
}

function toolResultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((block) => (block && typeof block === "object" && typeof block.text === "string" ? block.text : "")).join("\n");
}

// One transcript record as `{ assistant: [visible text], results: [tool result text] }`, per runner. Claude: the measured `assistant`/`user` message records. Codex: the rollout's `response_item` payloads (an assistant
// `message` with `output_text` parts; a `function_call_output`). Antigravity: the brain transcript's `PLANNER_RESPONSE` (its `content` text) and `GENERIC` (tool result) steps. The Codex and Antigravity shapes
// are read from the runners' documented record types and are NOT measured on a live ceremony here (named in the C70 Z notes); a record of no known shape is simply not read.
function transcriptRecordTexts(record, runner) {
  const none = { assistant: [], results: [], isAssistant: false };
  if (!record || typeof record !== "object") return none;
  if (runner === "codex") {
    const payload = record.payload;
    if (record.type !== "response_item" || !payload || typeof payload !== "object") return none;
    if (payload.type === "function_call_output") return { ...none, results: [typeof payload.output === "string" ? payload.output : toolResultText(payload.output?.content ?? payload.output)] };
    if (payload.type !== "message" || payload.role !== "assistant") return none;
    return { assistant: (Array.isArray(payload.content) ? payload.content : []).map((part) => (part && typeof part.text === "string" ? part.text : "")).filter((text) => text !== ""), results: [], isAssistant: true };
  }
  if (runner === "antigravity") {
    if (record.type === "PLANNER_RESPONSE") return { assistant: typeof record.content === "string" ? [record.content] : [], results: [], isAssistant: true };
    if (record.type === "GENERIC") return { ...none, results: [record.error, record.content].filter((value) => typeof value === "string") };
    return none;
  }
  const { message } = record;
  if (!message || typeof message !== "object") return none;
  if (record.type === "user" && Array.isArray(message.content)) {
    return { ...none, results: message.content.filter((block) => block && typeof block === "object" && block.type === "tool_result").map((block) => toolResultText(block.content)) };
  }
  if (record.type !== "assistant" || message.model === "<synthetic>") return none;
  if (typeof message.content === "string") return { assistant: [message.content], results: [], isAssistant: true };
  return { assistant: Array.isArray(message.content) ? message.content.filter((block) => block && typeof block === "object" && block.type === "text" && typeof block.text === "string").map((block) => block.text) : [], results: [], isAssistant: true };
}

function transcriptShowsPendingSigningCommand(transcriptPath, proofPath, runner = "claude", tokens = null) {
  const tail = readTranscriptTailUtf8(transcriptPath);
  if (tail === null) return true;
  let shown = false; let sawAssistant = false;
  for (const line of tail.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let record;
    try { record = JSON.parse(trimmed); } catch { continue; }
    const { assistant, results, isAssistant } = transcriptRecordTexts(record, runner);
    // C68 D8 R14: only the wait's own completed result (`"status":"proof-present"`) closes a ceremony. A readback that merely names the status in `waitAction.expected.statuses`
    // (inspect, push-init, push-prepare) also holds the proof path and used to make a command shown earlier unseen again, so a correct flow met this refusal.
    if (results.some((text) => /"status"\s*:\s*"proof-present"/u.test(text) && text.includes(proofPath))) shown = false;
    if (isAssistant) sawAssistant = true;
    if (assistant.some((text) => assistantTextShowsSigningCommand(text, proofPath, tokens))) shown = true;
  }
  // A Codex or Antigravity transcript in which no assistant message of the known shape was found cannot be judged: the wait is not refused on a shape that was not recognised.
  return shown || (runner !== "claude" && !sawAssistant);
}

// C66 F13: the host may not have flushed the assistant text block that holds the signing command when the wait is attempted. Only the REFUSING
// branch waits: three more reads, 200 ms apart (about 600 ms in all; this runs synchronously inside a PreToolUse hook). A command already shown
// returns on the first read.
const PROOF_WAIT_REREAD_DELAYS_MS = [200, 200, 200];

// C73 S3-A (Claude greenfield 2026-11-30, F-1): measured on the live transcript, the refusals of a command the PO could see were the host not yet having written the CURRENT assistant message (the text and the wait are
// one message) when the hook ran; the identical wait a few seconds later, with no new text, was admitted. The hook input names its own tool call (`tool_use_id`): until the transcript holds that id the message is not written
// yet, so the guard polls (about 4 s, stopping the moment the call appears) instead of refusing on a transcript that cannot show the message; once the call is in the transcript the text before it is too, and a missing
// command is a real refusal that needs no wait. Without an id (an older host, Codex, Antigravity) the 600 ms re-read above stays.
const PROOF_WAIT_FLUSH_DELAYS_MS = Object.freeze(Array.from({ length: 16 }, () => 250));
const transcriptHoldsToolUse = (transcriptPath, toolUseId) => { const tail = readTranscriptTailUtf8(transcriptPath); return tail !== null && tail.includes(toolUseId); };

/** `{ shown, callFlushed }`: callFlushed is true/false only when the hook input named its tool call, else null. */
function transcriptShowsSigningCommandAfterReread(transcriptPath, proofPath, runner, tokens, { toolUseId = null, delaysMs = null } = {}) {
  const shownNow = () => transcriptShowsPendingSigningCommand(transcriptPath, proofPath, runner, tokens);
  const delays = delaysMs ?? (toolUseId === null ? PROOF_WAIT_REREAD_DELAYS_MS : PROOF_WAIT_FLUSH_DELAYS_MS);
  const flushed = () => (toolUseId === null ? null : transcriptHoldsToolUse(transcriptPath, toolUseId));
  if (shownNow()) return { shown: true, callFlushed: flushed() };
  if (flushed() === true) return { shown: false, callFlushed: true };
  for (const delayMs of delays) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    if (shownNow()) return { shown: true, callFlushed: flushed() };
    if (flushed() === true) return { shown: false, callFlushed: true };
  }
  return { shown: false, callFlushed: toolUseId === null ? null : false, waitedMs: delays.reduce((sum, delayMs) => sum + delayMs, 0) };
}

// C76 P1 (live finding P-1, 2026-12-04, Claude on WSL): measured in the session transcript, the text that precedes a tool call in the same assistant message is never written to it (only a turn's FINAL text is), so a wait
// whose poNow sentence and signing command were in that text was refused four times. The second proof of "the PO was shown the command" is the signing step's own tool result in the CURRENT turn: the result of the plugin
// script that printed this exact signing command (awaitSignature.signAndWaitPair), bound to its own tool call in the same turn, for this proof path and (when the wait names one) this subject. A model's own claim never counts:
// a result with no tool call of the turn behind it, a call that does not run a plugin script (an echo), or a block that is no awaitSignature printout admits nothing. The visibility itself then moves to the turn end
// (pendingFinalTextWithoutCommand, read by hooks/proof-wait-stop-check.mjs): the PO reliably sees the FINAL text of a turn, so a turn that ends while the wait runs without the command there is held once.
// A signing step is `node <script>.mjs ...` run from the plugin's own scripts directory (the one proof-wait.mjs lives in), read with the same word parser as the wait command; the wait and the signing script themselves are not steps.
function isSigningStepCommand(command, root, toolName) {
  const words = simpleWords(toolName === "PowerShell" ? command.replace(/^\s*&\s+/u, "") : command, root, toolName === "PowerShell" ? { platform: "win32" } : {});
  if (!words || words.length < 2 || !/^node(?:\.exe)?$/iu.test(words[0].split(/[\\/]/u).pop())) return false;
  const script = resolve(root, words[1]);
  return /\.mjs$/u.test(script) && basename(script) !== "proof-wait.mjs" && basename(script) !== "po-human-approval.mjs" && sameNativePath(dirname(script), dirname(PROOF_WAIT_SCRIPT));
}
const recordBlocks = (record) => (Array.isArray(record?.message?.content) ? record.message.content.filter((block) => block !== null && typeof block === "object") : []);
// A user record that is a prompt (text), not only tool results, starts a turn; a host-injected meta record, and any record that carries a tool result (even beside a queued prompt), does not.
const startsTurn = (record) => record.type === "user" && record.isMeta !== true && !recordBlocks(record).some((block) => block.type === "tool_result")
  && (typeof record.message?.content === "string" || recordBlocks(record).length > 0);

/** The records of the turn the transcript ends in (after the last user prompt), or null when the transcript cannot be read. */
function currentTurnRecords(transcriptPath) {
  const tail = readTranscriptTailUtf8(transcriptPath);
  if (tail === null) return null;
  let turn = [];
  for (const line of tail.split(/\r?\n/u)) {
    let record;
    try { record = JSON.parse(line.trim()); } catch { continue; }
    if (record === null || typeof record !== "object") continue;
    if (startsTurn(record)) turn = []; else turn.push(record);
  }
  return turn;
}

// A signing step prints ONE JSON document (its report) on stdout, and the host's Bash tool result is stdout followed by stderr (the human lines), so the document is not the whole text: every `{` at the start of a line is tried
// as the start of a balanced JSON object, and its strings (the signing command with real newlines) are read as well as the raw text.
function jsonDocumentEnd(text, start) {
  let depth = 0; let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) { if (char === "\\") index += 1; else if (char === "\"") inString = false; continue; }
    if (char === "\"") inString = true; else if (char === "{") depth += 1; else if (char === "}" && --depth === 0) return index + 1;
  }
  return -1;
}
function resultStrings(raw) {
  const strings = [raw];
  const walk = (value, depth) => { if (typeof value === "string") strings.push(value); else if (depth < 8 && value !== null && typeof value === "object") for (const item of Object.values(value)) walk(item, depth + 1); };
  let tried = 0;
  for (const match of raw.matchAll(/^\{/gmu)) {
    const end = jsonDocumentEnd(raw, match.index);
    if (end < 0 || ++tried > 4) continue;
    try { walk(JSON.parse(raw.slice(match.index, end)), 0); } catch { /* not a document: the raw text alone is read */ }
  }
  return strings;
}

function turnHasSigningStepResult(records, proofPath, subjectSha256, root) {
  const commands = new Map();
  let printed = false;
  for (const record of records) {
    for (const block of recordBlocks(record)) {
      if (record.type === "assistant" && block.type === "tool_use" && typeof block.id === "string" && typeof block.input?.command === "string") commands.set(block.id, { command: block.input.command, toolName: block.name });
      if (record.type !== "user" || block.type !== "tool_result") continue;
      const result = toolResultText(block.content);
      if (/"status"\s*:\s*"proof-present"/u.test(result) && result.includes(proofPath)) { printed = false; continue; }
      const step = commands.get(block.tool_use_id);
      if (block.is_error === true || step === undefined || !isSigningStepCommand(step.command, root, step.toolName) || !result.includes("signAndWaitPair") || !result.includes(proofPath) || (subjectSha256 !== null && !result.includes(subjectSha256))) continue;
      if (resultStrings(result).some((text) => assistantTextShowsSigningCommand(text, proofPath))) printed = true;
    }
  }
  return printed;
}

const SIGNING_STEP_ROUTE_NOTE = "Note that text printed before a tool call in the same message is not always written to the transcript by the host (measured: only a turn's final text is), so a message printed before this wait may never be readable here. "
  + "The wait is also admitted when the transcript shows, in THIS turn, the result of the step that printed this exact signing command: run the step that prints the signing command (push-prepare, push-init, the approval or acceptance step) in this same turn, then start the wait, "
  + "and repeat the poNow sentence with its command lines as the final text of the turn (a turn that ends while the wait runs without the command in its final text is held at Stop).\n";

/** C73 G7a: how the awaited proof-wait call is started in the background, in the words of each runner's own tool (Claude: run_in_background; Codex: a background session; Antigravity: a background command). */
export function proofWaitBackgroundWording(runner) {
  if (runner === "codex") return "this exact proof-wait.mjs call as a background session (a command session that keeps running while you write your reply, never a foreground call that blocks the turn)";
  if (runner === "antigravity") return "this exact proof-wait.mjs call as a background command (never a foreground command that blocks the turn)";
  return "this exact proof-wait.mjs call with run_in_background: true";
}

/**
 * C47 (Claude live run): prose instructions alone repeatedly failed to keep Claude from entering `proof-wait.mjs`
 * without first printing the PO's copy-safe signing command in visible chat text, or from launching the wait in the
 * foreground behind a blocking tool spinner. When a live Claude transcript is present and the awaited proof is not
 * already on disk, refuse `proof-wait.mjs` until (1) a visible assistant `text` block in the transcript contains the
 * signing command for this ceremony and (2) `Bash` runs the wait with `run_in_background: true`.
 */
export function claudeProofWaitVisibilityRefusal({ input, command, root, toolName, runner, rereadDelaysMs = null }) {
  // ADR-0128 Decision 2 retired the background proof-wait launch requirement and its visibility/foreground refusals.
  return null;
  // C70 Z: Claude keeps the rule for every ceremony; Codex and Antigravity are held to it for the merged acceptance-and-push signature only (their other ceremonies are unchanged).
  if (!["claude", "codex", "antigravity"].includes(runner) || (toolName !== "Bash" && toolName !== "PowerShell")) return null;
  const target = parseProofWaitCommandTarget(command, root, toolName);
  if (target === null) return null;
  // C72 W1-E1 (B10): proof-wait.mjs requires --root; without it the wait fails only in the background output, where nobody reads it. Refuse it here, with the missing flag named.
  if (!target.hasRoot) {
    return verdict(
      2,
      "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-ROOT-MISSING: "
        + `the proof-wait.mjs command for ${target.proofPath} has no --root flag, and proof-wait.mjs requires it (--root <project> --proof <proof>).\n`
        + "Repair: issue the wait again with --root set to the project root, copied unchanged from the wait command the signing step printed (awaitSignature.waitAction / signAndWaitPair).\n",
    );
  }
  if (target.problem !== null) {
    return verdict(
      2,
      "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-PROOF-UNREADABLE: "
        + `the --proof value of this proof-wait.mjs command is not a proof reference: ${target.proofPath} (${target.problem}).\n`
        + "Repair: pass the proofPath the signing step printed, unchanged and spelled with forward slashes (scratch/<name>.json, or an absolute proof-<64 hex>.json); a backslash path is dropped or altered by the shell before the guard and the script read it.\n",
    );
  }
  const tokens = mergedTestListTokens(root, target.proofPath);
  if (runner !== "claude" && tokens === null) return null;
  if (observeProofFile(root, target.proofPath, target.subjectSha256).state === "present") return null;
  const transcriptPath = input?.transcript_path;
  if (typeof transcriptPath !== "string" || transcriptPath === "" || transcriptPath.includes("\0") || !existsSync(transcriptPath)) {
    return null;
  }
  const toolUseId = typeof input?.tool_use_id === "string" && input.tool_use_id !== "" && input.tool_use_id.length <= 200 ? input.tool_use_id : null;
  // C76 P1: Claude only (the other runners keep the text rule): the signing step's own result in this turn admits the wait; the final-text check at Stop carries the visibility guarantee from here.
  const stepRecords = runner === "claude" ? currentTurnRecords(transcriptPath) : null;
  const stepPrinted = stepRecords !== null && turnHasSigningStepResult(stepRecords, target.proofPath, target.subjectSha256, root);
  const seen = stepPrinted ? { shown: true, callFlushed: null } : transcriptShowsSigningCommandAfterReread(transcriptPath, target.proofPath, runner, tokens, { toolUseId, delaysMs: Array.isArray(rereadDelaysMs) ? rereadDelaysMs : null });
  if (!seen.shown) {
    // C73 S3-A: what the re-read established, in words: a flushed call means the missing text is real (retrying the same call cannot help); an unflushed one means the host had not written the message (one identical retry is right).
    // C76 P1: the host may never write the text before a tool call at all, so both notes name the signing-step route that does not depend on it.
    const lookedFor = seen.callFlushed === true ? "your tool call is already in the transcript, so nothing is left to wait for" : `re-read the transcript for ${seen.waitedMs === undefined ? "about 600 ms" : `${Math.round(seen.waitedMs / 100) / 10} s`}`;
    const flushNote = (seen.callFlushed === true
      ? "Your tool call is already in the transcript, and the transcript holds no signing command in a message the guard can read. Issuing this wait again without new reply text cannot succeed.\n"
      : (seen.callFlushed === false
        ? `The host had not written your current message to the transcript within ${Math.round((seen.waitedMs ?? 0) / 100) / 10} s, so a signing command printed in it could not be read. If you did print it in this message, issue the identical wait command once more (no new text is needed); if you did not, put it in your reply text first.\n`
        : "")) + SIGNING_STEP_ROUTE_NOTE;
    return verdict(
      2,
      "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN: "
        + `cannot wait for ${target.proofPath} because the PO's signing command ${tokens === null ? "" : "and the test list "}has not been printed in your visible assistant chat text yet.\n`
        + flushNote
        + `Looked for (and ${lookedFor}): ${signingTokenLookedFor(target.proofPath)}${tokens === null ? "" : `, together with the test list of this acceptance in the same message: ${tokens.start === null ? "the how-to-start path" : `the start path ${tokens.start}`}, every acceptance-criterion id (${tokens.ids.join(", ")}) and the purpose line "${tokens.purpose === null ? "Signing means ..." : tokens.purpose.source.replace(/\\/gu, "")}"`}.\n`
        + "The PO sees only your own chat message text, never tool outputs, JSON fields, thinking blocks, or background jobs.\n"
        // C72 W1-E1 (B10, D1): this refusal used to lead to an end of turn without a running wait ("type 'signed'"); it now ends in the wait, issued again at once.
        + `Repair: put the exact signing command in your reply text now: the complete poNow sentence INCLUDING the full copy-safe po-human-approval.mjs signing command block verbatim in your visible chat reply (never say 'run the command above'), then issue the IDENTICAL wait command again at once, in the same turn, before ending it (${proofWaitBackgroundWording(runner)}; do not change it), then write the same poNow sentence, including its command lines, once more as the final text of the message with no tool call after it (that second copy is the only permitted repeat); never end the turn without a running wait, because the PO must not have to say 'done'.\n`,
    );
  }
  if (runner === "claude" && toolName === "Bash" && input?.tool_input?.run_in_background !== true) {
    return verdict(
      2,
      "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-PROOF-WAIT-FOREGROUND: "
        + `proof-wait.mjs for ${target.proofPath} must run with run_in_background: true on Claude Code, not as a foreground Bash call.\n`
        + "A foreground wait blocks the UI behind a tool spinner for up to 570 seconds and hides or delays the signing prompt.\n"
        + "Repair: invoke the exact same proof-wait.mjs command with run_in_background: true (no repeated signing command between waits), then write the same poNow sentence, including its command lines, once more as the final text of the message with no tool call after it, and end your turn, so the PO sees the command as the final text and the background exit wakes your next turn.\n",
    );
  }
  return null;
}

// C72 W1-E1 (B10, D1): the reader of the Claude Stop check (hooks/proof-wait-stop-check.mjs). It uses the reader above, so "shown to the PO" means exactly what the wait guard means: a
// text block of the assistant, never a tool result or a tool_use input. A pending proof is one whose sign-intent command the assistant showed and for which no `proof-wait.mjs --proof <that proof>`
// call was started after it, no `"status":"proof-present"` result closed it, and no proof file sits on disk. Claude transcripts only; the Codex and Antigravity shapes are not read here.
// A proof is "shown" (command in text, no wait yet) or "waited" (a wait was started after the showing and was not refused). Showing the same command again after the wait (the sanctioned final repeat of the sentence) keeps "waited";
// only a `"status":"proof-present"` result closes the ceremony. A wait whose tool result is an error or a guard refusal (the D1 class: refused, then the turn ended) does not count and puts the proof back to "shown".
// The quote characters allowed between a flag and its value cover the PowerShell rendering (`'--request' '<path>'`) of the copy-safe command, whose text the reader resolves into one line.
// C72 W6-RC (W5-A alias): `--proof-request` is accepted by sign-intent as a spelling of `--request`, so both flag names are read; the printers still print `--request`.
const SIGN_INTENT_REQUEST = /sign-intent\b[^\n]*?--(?:proof-)?request["']?\s+["']?([^\s"']+)["']?/gu;
const SIGN_INTENT_DIGEST = /sign-intent\b[^\n]*?--intent-sha256["']?\s+["']?([a-f0-9]{64})["']?/gu;
const WAIT_PROOF_FLAG = /--proof\s+(?:"([^"]+)"|'([^']+)'|(\S+))/gu;
const REFUSED_RESULT = /BLOCKED \(guard-|\bGUARD-[A-Z-]+\b/u;

export function pendingSigningWithoutWait(transcriptPath, root) {
  const tail = typeof transcriptPath === "string" && existsSync(transcriptPath) ? readTranscriptTailUtf8(transcriptPath) : null;
  if (tail === null) return [];
  const proofs = new Map();
  const waitIds = new Map();
  const nameOf = (reference) => basename(normalizeProofReference(reference));
  const show = (proofName, proofPath) => { if (proofs.get(proofName)?.state !== "waited") proofs.set(proofName, { proofName, proofPath, state: "shown", waitId: null }); };
  for (const line of tail.split(/\r?\n/u)) {
    let record;
    try { record = JSON.parse(line.trim()); } catch { continue; }
    if (record?.type === "user") {
      for (const block of Array.isArray(record.message?.content) ? record.message.content : []) {
        if (block?.type !== "tool_result") continue;
        const result = toolResultText(block.content);
        if (/"status"\s*:\s*"proof-present"/u.test(result)) { for (const name of [...proofs.keys()]) if (result.includes(name)) proofs.delete(name); continue; }
        // C72 W4-G3 (W3-E2 follow-up): a wait that ran out exits 0 with `"status":"awaiting-signature"` (it used to be an error exit): no wait is running, so the proof is "shown" again, exactly as for
        // the refused wait below. The result names its proof; it arrives under the wait's own tool_use_id or, for a background wait read back later, under another id, so an unknown id is matched by proof name.
        if (/"status"\s*:\s*"awaiting-signature"/u.test(result)) {
          const own = waitIds.get(block.tool_use_id);
          for (const entry of own !== undefined ? [proofs.get(own)] : [...proofs.values()].filter((candidate) => result.includes(candidate.proofName))) {
            if (entry !== undefined && entry.state === "waited" && (own === undefined || entry.waitId === block.tool_use_id)) { entry.state = "shown"; entry.waitId = null; }
          }
          continue;
        }
        const waited = proofs.get(waitIds.get(block.tool_use_id));
        if (waited !== undefined && waited.waitId === block.tool_use_id && (block.is_error === true || REFUSED_RESULT.test(result))) { waited.state = "shown"; waited.waitId = null; }
      }
      continue;
    }
    const blocks = record?.type === "assistant" && record.message?.model !== "<synthetic>" && Array.isArray(record.message?.content) ? record.message.content : [];
    for (const block of blocks) {
      if (block?.type === "text" && typeof block.text === "string") {
        const haystack = searchableAssistantText(block.text);
        if (!haystack.includes("po-human-approval.mjs")) continue;
        for (const match of haystack.matchAll(SIGN_INTENT_REQUEST)) {
          const name = nameOf(match[1]);
          if (/^[A-Za-z0-9._-]*request-[A-Za-z0-9._-]+\.json$/u.test(name)) { const proofName = name.replace("request-", "proof-"); show(proofName, `scratch/${proofName}`); }
        }
        for (const match of haystack.matchAll(SIGN_INTENT_DIGEST)) show(`proof-${match[1]}.json`, null);
      } else if (block?.type === "tool_use" && typeof block.input?.command === "string" && block.input.command.includes("proof-wait.mjs")) {
        for (const match of block.input.command.matchAll(WAIT_PROOF_FLAG)) {
          const entry = proofs.get(nameOf(match[1] ?? match[2] ?? match[3]));
          if (entry !== undefined) { entry.state = "waited"; entry.waitId = block.id ?? null; waitIds.set(block.id, entry.proofName); }
        }
      }
    }
  }
  return [...proofs.values()].filter((entry) => entry.state === "shown" && (entry.proofPath === null || observeProofFile(root, entry.proofPath).state !== "present"));
}

/**
 * C76 P1: the turn-end half of the wait admission by the signing step's result. A wait that is running (started in the current turn, not refused, no proof-present or awaiting-signature result for it, no proof file on disk) whose
 * proof's signing command was printed by a signing step of this same turn is pending when the turn's FINAL text (the assistant text after the last tool call or tool result, the only text the host reliably shows) lacks that
 * command. The test list of a merged acceptance-and-push proof is judged here too, with the guard's own tokens. Claude transcripts only. `blockKey` is distinct from the proof name so an earlier "shown, no wait" block of the same proof cannot swallow it.
 */
export function pendingFinalTextWithoutCommand(transcriptPath, root) {
  const records = typeof transcriptPath === "string" && existsSync(transcriptPath) ? currentTurnRecords(transcriptPath) : null;
  if (records === null) return [];
  const lastToolIndex = records.reduce((last, record, index) => (recordBlocks(record).some((block) => block.type === "tool_use" || block.type === "tool_result") ? index : last), -1);
  const finalTexts = records.slice(lastToolIndex + 1).filter((record) => record.type === "assistant" && record.message?.model !== "<synthetic>")
    .flatMap((record) => (typeof record.message.content === "string" ? [record.message.content] : recordBlocks(record).filter((block) => block.type === "text" && typeof block.text === "string").map((block) => block.text)));
  return [...runningWaitsAfterSigningStep(records, root).values()]
    .filter((target) => !finalTexts.some((text) => assistantTextShowsSigningCommand(text, target.proofPath, mergedTestListTokens(root, target.proofPath))))
    .map((target) => ({ proofName: basename(target.proofPath), proofPath: target.proofPath, kind: "final-text", blockKey: `final-text:${basename(target.proofPath)}` }));
}

/** The proof names of the waits that run in the current turn after a signing step printed their command: for these, a command that only the final text shows is the expected shape, not a "shown, no wait started after it" ceremony. */
export function proofNamesWithRunningWaitAfterSigningStep(transcriptPath, root) {
  const records = typeof transcriptPath === "string" && existsSync(transcriptPath) ? currentTurnRecords(transcriptPath) : null;
  return records === null ? new Set() : new Set([...runningWaitsAfterSigningStep(records, root).values()].map((target) => basename(target.proofPath)));
}

// proofPath -> wait target, for each proof-wait call of the turn that is not refused, has no proof-present or awaiting-signature result, has no matching proof file on disk, and follows a signing step of this turn for that proof.
function runningWaitsAfterSigningStep(records, root) {
  const running = new Map();
  records.forEach((record, index) => {
    if (record.type !== "assistant") return;
    for (const block of recordBlocks(record)) {
      if (block.type !== "tool_use" || typeof block.input?.command !== "string" || !block.input.command.includes("proof-wait.mjs")) continue;
      const target = parseProofWaitCommandTarget(block.input.command, root, block.name === "PowerShell" ? "PowerShell" : "Bash");
      if (target === null || !target.hasRoot || target.problem !== null || running.has(target.proofPath)) continue;
      let alive = true;
      for (const later of records.slice(index + 1)) {
        for (const result of recordBlocks(later).filter((candidate) => later.type === "user" && candidate.type === "tool_result")) {
          const text = toolResultText(result.content);
          if (result.tool_use_id === block.id && (result.is_error === true || REFUSED_RESULT.test(text))) alive = false;
          if (/"status"\s*:\s*"(?:proof-present|awaiting-signature)"/u.test(text) && text.includes(target.proofPath)) alive = false;
        }
      }
      if (alive && observeProofFile(root, target.proofPath, target.subjectSha256).state !== "present" && turnHasSigningStepResult(records.slice(0, index + 1), target.proofPath, target.subjectSha256, root)) running.set(target.proofPath, target);
    }
  });
  return running;
}

/**
 * Return just the mutating file operands of an in-place sed invocation.
 *
 * Sed's first non-option operand is its program unless an earlier -e/-f
 * supplied one.  It is therefore not a pathname, even when a perfectly
 * ordinary address begins with `/` (for example `/^alpha/d`).  Treating every
 * argv item as a file made that program look like an external absolute path
 * and incorrectly routed an in-root scratch edit through the cross-repository
 * denial.  Keep this parser deliberately small: it recognises only sed's
 * program-bearing options and returns the remaining non-option operands as
 * files.  Unknown options stay options rather than becoming paths.
 */
function sedInPlaceFileOperands(args) {
  const files = [];
  let programSupplied = false;
  let awaitingProgramOption = null;
  let optionsEnded = false;

  for (const arg of args) {
    if (awaitingProgramOption !== null) {
      programSupplied = true;
      awaitingProgramOption = null;
      continue;
    }
    if (!optionsEnded && arg === "--") {
      optionsEnded = true;
      continue;
    }
    if (!optionsEnded && arg.startsWith("--")) {
      if (arg === "--expression" || arg === "--file") awaitingProgramOption = arg;
      else if (arg.startsWith("--expression=") || arg.startsWith("--file=")) programSupplied = true;
      continue;
    }
    if (!optionsEnded && arg.startsWith("-") && arg !== "-") {
      const shortOptions = arg.slice(1);
      const programOptionIndex = shortOptions.search(/[ef]/u);
      if (programOptionIndex >= 0) {
        if (programOptionIndex === shortOptions.length - 1) awaitingProgramOption = shortOptions[programOptionIndex];
        else programSupplied = true;
      }
      continue;
    }
    if (!programSupplied) {
      programSupplied = true;
      continue;
    }
    files.push(arg);
  }
  return files;
}

// C6g1 F1 (ALF-C-C6G1-CORR-A): closed option tables for the cp/mv/install write-target judgement. An option that is
// not listed could consume or name a path operand, so the whole command fails closed instead of being guessed at.
const COPY_MOVE_INSTALL_OPTIONS = Object.freeze({
  cp: Object.freeze({
    shortFlags: "abdfHilLnPpRrsTuvxZ",
    shortValues: "St",
    longFlags: ["archive", "attributes-only", "backup", "copy-contents", "debug", "dereference", "force", "interactive", "link",
      "no-clobber", "no-dereference", "no-target-directory", "one-file-system", "parents", "preserve", "recursive", "reflink",
      "remove-destination", "strip-trailing-slashes", "symbolic-link", "update", "verbose", "context", "help", "version"],
    longValues: ["no-preserve", "sparse", "suffix", "target-directory"],
  }),
  mv: Object.freeze({
    shortFlags: "bfinTuvZ",
    shortValues: "St",
    longFlags: ["backup", "debug", "exchange", "force", "interactive", "no-clobber", "no-copy", "no-target-directory",
      "strip-trailing-slashes", "update", "verbose", "context", "help", "version"],
    longValues: ["suffix", "target-directory"],
  }),
  install: Object.freeze({
    shortFlags: "bcCdDpsTvZ",
    shortValues: "gmoSt",
    longFlags: ["backup", "compare", "debug", "directory", "no-target-directory", "preserve-timestamps", "preserve-context",
      "strip", "verbose", "context", "help", "version"],
    longValues: ["group", "mode", "owner", "strip-program", "suffix", "target-directory"],
  }),
});

/**
 * Every operand a cp/mv/install command writes, creates or removes, or null when an option cannot be placed.
 * cp and install write the destination (the -t/--target-directory value, else the last operand) and only read their
 * sources; mv also REMOVES every source; install -d creates every operand. `-t` is recognised glued, inside a short-option
 * cluster (-rtDIR, -vt DIR) and as any unambiguous prefix of --target-directory, as the underlying getopt does.
 */
function copyMoveInstallWrittenOperands(executable, args, readSources = null) {
  const spec = COPY_MOVE_INSTALL_OPTIONS[executable];
  const operands = [];
  let targetDirectory = null;
  let targetCount = 0;
  let createsDirectories = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") { operands.push(...args.slice(index + 1)); break; }
    if (arg === "-" || !arg.startsWith("-")) { operands.push(arg); continue; }
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = arg.slice(2, equals < 0 ? undefined : equals);
      const known = [...spec.longFlags, ...spec.longValues];
      const matches = known.includes(name) ? [name] : known.filter((candidate) => name !== "" && candidate.startsWith(name));
      if (matches.length !== 1) return null;
      const option = matches[0];
      if (spec.longValues.includes(option)) {
        const value = equals >= 0 ? arg.slice(equals + 1) : args[++index];
        if (value === undefined) return null;
        if (option === "target-directory") { targetCount += 1; targetDirectory = value; }
      }
      if (executable === "install" && option === "directory") createsDirectories = true;
      continue;
    }
    for (let at = 1; at < arg.length; at += 1) {
      const letter = arg[at];
      if (spec.shortValues.includes(letter)) {
        const glued = arg.slice(at + 1);
        const value = glued !== "" ? glued : args[++index];
        if (value === undefined) return null;
        if (letter === "t") { targetCount += 1; targetDirectory = value; }
        break;
      }
      if (!spec.shortFlags.includes(letter)) return null;
      if (executable === "install" && letter === "d") createsDirectories = true;
    }
  }
  if (targetCount > 1) return null;
  // C6g1 G1-D3-F1: a cp/install source is only READ; hand it back so the caller can apply the passive read policy to it.
  if (readSources !== null && executable !== "mv" && !createsDirectories) {
    readSources.push(...(targetDirectory === null ? operands.slice(0, -1) : operands));
  }
  const written = [];
  if (executable === "install" && createsDirectories) written.push(...operands);
  else if (targetDirectory === null && operands.length > 0) written.push(operands[operands.length - 1]);
  if (targetDirectory !== null) written.push(targetDirectory);
  if (executable === "mv") written.push(...(targetDirectory === null ? operands.slice(0, -1) : operands));
  return written;
}

const CREDENTIAL_SECRET_BASENAME = new RegExp(
  PASSIVE_READ_CREDENTIAL_ROOTS.secretBasenameRegex.source, PASSIVE_READ_CREDENTIAL_ROOTS.secretBasenameRegex.flags,
);

const SESSION_COLLECTION_COPY_ROOTS = Object.freeze([
  ".codex/sessions", ".codex/skills", ".claude/projects",
  ".gemini/antigravity", ".gemini/tmp", ".antigravity",
]);
/**
 * C6g1 G1-D3-F1 (AC-179) + C90-G1 + C92-C1: an OUTSIDE cp/install source is a read "subject to the read policy".
 * Refuses credential roots, runner session collections (Claude/Codex/Gemini/Antigravity), system pseudo roots,
 * ancestors of those roots, secret basenames, recursive directory copies from outside the project root (unless
 * inside BOUNDED_PIPELINE_ADDITIONAL_ROOTS), and any physically existing outside source refused by isAllowedPassiveReadTarget.
 */
function isCredentialCopySource(arg, root, { recursive = false } = {}) {
  if (typeof arg !== "string" || arg === "" || arg.startsWith("-")) return false;
  const home = homedir();
  let raw = arg;
  if (arg === "~") raw = home;
  else if (arg.startsWith("~/") || arg.startsWith("~\\")) raw = join(home, arg.slice(2));
  else if (arg.startsWith("~")) return true;
  const target = resolve(root, raw);
  if (pathInside(root, target)) return false;
  const fold = (path) => (process.platform === "win32" ? path.toLowerCase() : path);
  const foldedTarget = fold(target);
  const roots = [
    ...PASSIVE_READ_CREDENTIAL_ROOTS.homeRelativePaths.map((path) => resolve(home, path)),
    ...SESSION_COLLECTION_COPY_ROOTS.map((path) => resolve(home, path)),
    ...PASSIVE_READ_CREDENTIAL_ROOTS.posixAbsolutePaths,
    ...PASSIVE_READ_CREDENTIAL_ROOTS.systemPseudoRoots,
  ];
  if (roots.some((credentialRoot) => {
    const foldedRoot = fold(credentialRoot);
    return pathInside(foldedRoot, foldedTarget) || pathInside(foldedTarget, foldedRoot);
  }) || CREDENTIAL_SECRET_BASENAME.test(basename(target))) return true;
  // C92-C1 (TabletApp_claude G8): refuse recursive cp (-r/-R/-a) from an outside-root neighbor directory into the repo.
  if (recursive && !BOUNDED_PIPELINE_ADDITIONAL_ROOTS.some((boundary) => typeof boundary === "string" && boundary !== "" && pathInside(boundary, target))) {
    return true;
  }
  if (existsSync(target) && !isAllowedPassiveReadTarget(arg, {
    rootDir: root, recursive: true, additionalRecursiveRoots: BOUNDED_PIPELINE_ADDITIONAL_ROOTS,
  })) return true;
  return false;
}

/**
 * Identify the concrete cross-repository mutation patterns involved in local
 * plugin development. Read-only commands remain handled by the diagnostic
 * allowlist; unknown commands do not gain mutation authority from this helper.
 */
export function isForbiddenCrossRepositoryMutation(command, root, dependencies = {}) {
  const parsed = parseGuardCommand(command, root, { platform: CLAUDE_BASH_SHELL_DIALECT_PLATFORM });
  if (isAgentPoPublicCommand(command, root)) return false;
  const poArgs = poApprovalArgs(command, root, PO_APPROVAL_GATE_SCRIPT);
  if (poArgs !== null) {
    // GF-078 bug 3: a bare, argument-free --help/--version is read-only and informational --
    // it mutates nothing, in this repository or any other, unlike every other shape this
    // script accepts (which is why every OTHER shape still falls straight through to the
    // blanket refusal below, unchanged). Narrow by construction: exactly one argument,
    // exactly one of the two flags; "prepare --help" or "--help extra" still hits the
    // blanket refusal exactly as before.
    if (poArgs.length === 1 && ["--help", "--version"].includes(poArgs[0])) return false;
    return true;
  }
  if (isBoundedReadOnlyPipeline(parsed, root, BOUNDED_PIPELINE_ADDITIONAL_ROOTS)) return false;
  if (isBoundedGrepPipeline(parsed, root)) return false;
  if (isBoundedCatPipeline(parsed, root, BOUNDED_PIPELINE_ADDITIONAL_ROOTS)) return false;
  if (isBoundedGitPipeline(parsed, root, BOUNDED_PIPELINE_ADDITIONAL_ROOTS)) return false;
  if (isBoundedReadOnlyAndChain(command, root)) return false;
  if (isReadOnlyDiagnosticCommandWithTrailingStderrRedirect(command, root)) return false;
  if (isReadOnlyDiagnosticCommand(command, root)) return false;
  if (parsed.parseStatus !== "accepted" && hasExternalOutputRedirect(command, root)) return true;
  if (parsed.parseStatus === "accepted" && parsed.redirects.length > 0) {
    const windows = parsed.dialect === "windows-direct" || parsed.dialect === "windows-readonly-pipeline";
    const readWithNullRedirect = parsed.redirects.every((redirect) => isNullDeviceOutputRedirect(redirect, windows))
      && (isOutsideRootSingleCommandRead(parsed, root)
        || isOutsideRootBoundedDiagnosticRead(parsed, root)
        || isRejectedReadFamilyCommand(command, root));
    return parsed.redirects.some((redirect) => {
      if (isNullDeviceStderrRedirect(redirect.fd, redirect.target)) return false;
      if (readWithNullRedirect && isNullDeviceOutputRedirect(redirect, windows)) return false;
      const target = commandPath(redirect.target, root);
      return target !== null && !pathInside(root, target);
    });
  }
  const words = simpleWords(command, root);
  if (!words || words.length === 0) return false;
  const exists = dependencies.existsSyncFn ?? existsSync;
  const executable = basename(words[0]).toLowerCase();
  const args = words.slice(1);

  if (/codex(?:\.exe)?$/iu.test(executable)) {
    const pluginIndex = args.indexOf("plugin");
    if (pluginIndex >= 0) {
      const operation = args[pluginIndex + 1];
      if (["add", "remove", "update", "install", "uninstall"].includes(operation)) return true;
      if (operation === "marketplace"
        && ["add", "remove", "update"].includes(args[pluginIndex + 2])) return true;
    }
  }

  if (["python", "python3", "py"].includes(executable)) {
    const scriptIndex = args.findIndex((arg) => basename(arg) === "update_plugin_cachebuster.py");
    if (scriptIndex >= 0) {
      const target = commandPath(args[scriptIndex + 1], root);
      return !pipelineSourceRoot(root, exists) || target === null || !pathInside(root, target);
    }
  }

  if (executable === "git") {
    const cIndex = args.indexOf("-C");
    if (cIndex >= 0) {
      const target = commandPath(args[cIndex + 1], root);
      if (target !== null && !pathInside(root, target)
        && !isReadOnlyDiagnosticCommand(command, root)
        && !isReadOnlyGitVerbCommand(args, cIndex)) return true;
    }
  }

  const mutatingTargets = new Set([
    "cp", "mv", "rm", "mkdir", "rmdir", "touch", "chmod", "chown", "chgrp",
    "ln", "install", "truncate", "tee", "rsync",
  ]);
  if (mutatingTargets.has(executable)) {
    let written = args;
    if (["cp", "mv", "install"].includes(executable)) {
      // C6g1 F1: judge EVERY operand written, created or removed (destination or -t value, every mv source, every install -d
      // operand); an outside READ source of cp/install stays allowed, and an option the closed tables cannot place fails closed.
      const readSources = [];
      written = copyMoveInstallWrittenOperands(executable, args, readSources);
      if (written === null) return true;
      const recursiveCopy = executable === "cp" && args.some((flag) => flag === "--recursive" || flag === "--archive" || (/^-[^-]/u.test(flag) && /[rRa]/u.test(flag.slice(1))));
      if (readSources.some((arg) => isCredentialCopySource(arg, root, { recursive: recursiveCopy }))) return true;
      return written.some((arg) => {
        const target = commandPath(arg, root);
        return target !== null && !pathInside(root, target);
      });
    }
    // G20-60: every operand is judged by the path it resolves to, a relative `../..` escape included (`rm -rf ../../Library`
    // was admitted while `rm -rf ~/Library` was refused). Only a symbolic link's TARGET operand of `ln` is not a write.
    const lastOperand = written.filter((arg) => !arg.startsWith("-")).at(-1);
    const judged = executable === "ln" ? written.filter((arg) => isShellExternalPathToken(arg) || arg === lastOperand) : written;
    return judged.some((arg) => {
      const target = commandPath(arg, root);
      return target !== null && !pathInside(root, target);
    });
  }
  if (executable === "sed" && args.some((arg) => /^-[^-]*i/u.test(arg) || /^--in-place(?:=|$)/u.test(arg))) {
    return sedInPlaceFileOperands(args).some((arg) => {
      const target = commandPath(arg, root);
      return target !== null && isShellExternalPathToken(arg) && !pathInside(root, target);
    });
  }
  return false;
}

export function isHostOnlyClaudeCaptureInvocation(command, root, toolName = "Bash") {
  if (typeof command !== "string") return false;
  const body = toolName === "PowerShell" ? command.replace(/^\s*&\s+/u, "") : command;
  const parsed = parseGuardCommand(body, root, toolName === "PowerShell" ? {platform:"win32"} : {});
  if (parsed.parseStatus !== "accepted") return false;
  const producers = new Set(["claude-task-output-scope-posttool.mjs", "claude-intake-prompt-capture.mjs"]);
  return parsed.segments.some(segment => {
    const executable = basename(segment.executable.replaceAll("\\", "/")).toLowerCase();
    if (!["node", "node.exe"].includes(executable)) return false;
    return segment.argv.some(word => producers.has(basename(word.replaceAll("\\", "/"))));
  });
}
