#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Claude Stop hook (C72 W1-E1, PO tile B10; D1 "the agent does not notice my signature"): a turn must not end with a signing command shown to the PO and no wait
 * started after it. Measured in a Windows run: the wait was started before the reply carrying the command was in the transcript, the guard refused it, the agent then
 * printed the command and ended its turn without a wait, and the PO had to type "done". The transcript reader is the one the wait guard uses (lib/guard/po-commands.mjs),
 * so "shown" means a text block of the assistant, never a tool result or script output.
 *
 * C76 P1 (live finding P-1): the Claude host never persists the text that precedes a tool call, so the wait guard also admits a wait on the signing step's own tool result in the current turn; this hook then
 * carries the visibility guarantee at the turn end: a running wait whose signing command is missing from the turn's FINAL text holds the stop once (`pendingFinalTextWithoutCommand`, its own marker key `final-text:<proof>`).
 *
 * The two cases in which this hook holds a turn (a command shown with no wait started; a wait running without the command in the final text), and it never traps the session:
 *   - once per pending proof: the key is written to `.claude/.proof-wait-stop-<session_id>.json` BEFORE the block is emitted; a failed write, an unresolvable session id,
 *     an unreadable transcript or any fault emits nothing (a loop here would be worse than silence);
 *   - `stop_hook_active` (the host's own sign that a stop hook already continued this stop) never blocks again.
 * Output: `{"decision":"block","reason":...}` or nothing, exit 0 always.
 *
 * C72 W2-E (B10 rest): one core for the three runners. `--runner claude` (the default) reads the Claude transcript as it is; `--runner codex` reads the rollout's `response_item` records (an assistant `message`, a `function_call`
 * and its `function_call_output`), registered on the Stop event in hooks/codex-hooks.json; `--runner antigravity` reads the brain transcript (`PLANNER_RESPONSE` text, `GENERIC` results, and any other step through the
 * strings it carries), called by hooks/antigravity-stop-hook.mjs, whose Stop event is not established to hold a turn: it relays the reason to stderr and keeps stdout `{}`. The non-Claude records are translated into the
 * Claude record shape in memory (a private temporary file for the one shared reader, removed at once), so "shown to the PO" and "a wait started" mean exactly what they mean for Claude. The Codex and Antigravity shapes are read
 * from the runners' documented record types and are not measured on a live ceremony here. Their once-per-proof marker lives in `scratch/` (C73 R2: the onboarding seed ignores it; `.agent-pipeline/` was not ignored and the marker dirtied the tree); the Claude one stays in `.claude/`. Both are removed once no proof is pending.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { pendingFinalTextWithoutCommand, pendingSigningWithoutWait, proofNamesWithRunningWaitAfterSigningStep } from "../lib/guard/po-commands.mjs";
import { nativeHookSessionId } from "../lib/native-hook-failure-memory.mjs";
import { commandText, PROOF_WAIT_DEFAULT_SECONDS, proofWaitCommand, signCommandForProof } from "../lib/signed-proof-wait.mjs";

const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024;
const BLOCKED_LIMIT = 50;
const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/u;
const RUNNERS = new Set(["claude", "codex", "antigravity"]);

export const markerPath = (root, sessionId, runner = "claude") => (runner === "claude"
  ? join(root, ".claude", `.proof-wait-stop-${sessionId}.json`)
  : join(root, "scratch", `.proof-wait-stop-${runner}-${sessionId}.json`));

const assistantRecord = (blocks) => ({ type: "assistant", message: { role: "assistant", content: blocks } });
const toolResultRecord = (id, content, isError = false) => ({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: typeof content === "string" ? content : JSON.stringify(content ?? ""), ...(isError ? { is_error: true } : {}) }] } });
/** C73 G2 (CX5): the output an exec_command returns when its yield ran out while the process still runs. A turn that ends now ends that wait with it, so it is read like a refused wait: the proof is shown again. */
const YIELDED_RUNNING = /\bProcess running with session ID\b/u;
const toolUseRecord = (id, command) => assistantRecord([{ type: "tool_use", id, name: "Bash", input: { command } }]);

/** The command text of a Codex `function_call` (its `arguments` is JSON: a `command` argv or string, or `cmd`); unparsable arguments are kept as they are. */
function codexCommand(args) {
  try {
    const parsed = JSON.parse(args);
    const value = parsed?.command ?? parsed?.cmd;
    // C73 G2 (CX5b): a wait is matched by its script and proof, never by the interpreter. An argv array that runs the interpreter directly (`[node, script, --root, ..., --timeout, 570]`) has its script in the middle, so the whole
    // argv is read; a shell wrapper (`[bash, -lc, "<command>"]`) reads as before because its command is one element of that same text.
    if (Array.isArray(value)) return value.map((part) => String(part ?? "")).join(" ");
    if (typeof value === "string") return value;
  } catch { /* the raw text is searched instead */ }
  return typeof args === "string" ? args : "";
}

/** Every string a record carries, depth-bounded. */
function stringsOf(value, depth = 0) {
  if (typeof value === "string") return [value];
  if (depth > 6 || value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap((item) => stringsOf(item, depth + 1));
}

/** One runner record as zero or more Claude-shaped records. */
function claudeShaped(runner, record, index, waitCalls = new Set()) {
  if (record === null || typeof record !== "object") return [];
  if (runner === "codex") {
    const payload = record.payload;
    if (record.type !== "response_item" || payload === null || typeof payload !== "object") return [];
    if (payload.type === "message" && payload.role === "assistant") {
      return [assistantRecord((Array.isArray(payload.content) ? payload.content : []).filter((part) => typeof part?.text === "string").map((part) => ({ type: "text", text: part.text })))];
    }
    if (payload.type === "function_call") {
      const id = String(payload.call_id ?? `cx-${index}`), command = codexCommand(payload.arguments);
      if (command.includes("proof-wait.mjs")) waitCalls.add(id);
      return [toolUseRecord(id, command)];
    }
    if (payload.type === "function_call_output") {
      const id = String(payload.call_id ?? ""), output = typeof payload.output === "string" ? payload.output : payload.output?.content ?? payload.output;
      return [toolResultRecord(id, output, waitCalls.has(id) && YIELDED_RUNNING.test(typeof output === "string" ? output : JSON.stringify(output ?? "")))];
    }
    return [];
  }
  if (record.type === "PLANNER_RESPONSE") return typeof record.content === "string" ? [assistantRecord([{ type: "text", text: record.content }])] : [];
  if (record.type === "GENERIC") return [toolResultRecord("", [record.error, record.content].filter((value) => typeof value === "string").join("\n"))];
  if (record.type === "USER_INPUT") return [];
  const waitText = stringsOf(record).find((value) => value.includes("proof-wait.mjs"));
  return waitText === undefined ? [] : [toolUseRecord(`agy-${index}`, waitText)];
}

/** The pending proofs of a Codex or Antigravity transcript: translated in memory, read by the one shared reader, never trapping (a fault is no pending proof). */
function pendingForRunner(runner, transcriptPath, root) {
  let scratch = null;
  try {
    if (typeof transcriptPath !== "string" || transcriptPath === "" || transcriptPath.includes("\0") || !existsSync(transcriptPath)) return [];
    const raw = readFileSync(transcriptPath, "utf8");
    const text = raw.length > MAX_TRANSCRIPT_BYTES ? raw.slice(raw.length - MAX_TRANSCRIPT_BYTES) : raw;
    const records = [], waitCalls = new Set();
    text.split(/\r?\n/u).forEach((line, index) => { try { records.push(...claudeShaped(runner, JSON.parse(line), index, waitCalls)); } catch { /* a line that is no record is not read */ } });
    scratch = mkdtempSync(join(tmpdir(), "proof-wait-stop-"));
    const shaped = join(scratch, "transcript.jsonl");
    writeFileSync(shaped, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
    return pendingSigningWithoutWait(shaped, root);
  } catch { return []; } finally { if (scratch !== null) rmSync(scratch, { recursive: true, force: true }); }
}

function readMarker(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed?.blocked) ? parsed.blocked.filter((key) => typeof key === "string").slice(-BLOCKED_LIMIT) : [];
  } catch { return []; }
}

function writeMarker(path, blocked) {
  try {
    if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ blocked: blocked.slice(-BLOCKED_LIMIT) }, null, 2)}\n`);
    return true;
  } catch { return false; }
}

/** The instruction: what is pending, the exact wait command where it can be derived, and why ending the turn is wrong. */
export function blockReason(entry, root, runner = "claude") {
  // C76 P1: the wait runs (admitted on the signing step's own result), the command is missing from the FINAL text: the instruction is to print it, never to start a second wait.
  if (entry.kind === "final-text") {
    const sign = signCommandForProof(root, entry.proofPath);
    return `Pipeline: the wait for ${entry.proofName} is running and the signing step printed the PO's signing command in this turn, but your final message does not carry it. The PO reliably sees only the final text of a turn (the text before a tool call is not always shown), so they would not find the command. `
      + `Ending the turn now is wrong: write the poNow sentence of that signing step (report.awaitSignature.poNow), INCLUDING its command lines, as the final text of your message with no tool call after it${sign === null ? "" : `: ${commandText(sign)}`}; do not start a second wait, the first keeps running. This is said once for this proof.`;
  }
  const wait = entry.proofPath === null
    ? `the identical wait for ${entry.proofName} that the signing step printed (awaitSignature.waitAction), with --root and --proof set as printed`
    : commandText(proofWaitCommand(root, entry.proofPath));
  const shown = `Pipeline: you showed the PO the signing command for ${entry.proofName} but started no wait for it after that, so the PO would have to come back and say "done" before anything continues. Ending the turn now is wrong: start the wait now, in this same turn, `;
  // C73 G2 (CX5): Codex exec_command has no background mode. A wait that was started with a short yield (1000 ms) keeps running only while the turn lasts, so the Codex route is ONE foreground exec_command whose yield covers the whole window, or write_stdin polls until the output holds a status.
  if (runner === "codex") {
    return `${shown}as ONE foreground exec_command (Codex has no background mode) whose yield_time_ms covers the whole window, at least ${(PROOF_WAIT_DEFAULT_SECONDS + 30) * 1000}, or poll its session with write_stdin until the output holds status proof-present or awaiting-signature: ${wait}. A wait that only yielded dies with the turn; never end the turn while a proof is awaited. This is said once for this proof.`;
  }
  // C73 G2 (AG6d): Antigravity folds the text that precedes a tool call, so the PO saw no command; the final message after the wait has started carries the signing command again.
  const sign = runner === "antigravity" && entry.proofPath !== null ? signCommandForProof(root, entry.proofPath) : null;
  const again = sign === null ? "" : ` The PO sees only your final message: once the wait has started, repeat the signing command in it, as the last text with no tool call after it: ${commandText(sign)}`;
  return `${shown}as a background shell call (run_in_background): ${wait}. Then end the turn.${again} This is said once for this proof.`;
}

/** The proofs whose signing command was shown and for which no wait was started after it. */
function pendingProofs({ input, root, runner }) {
  const transcriptPath = input?.transcript_path ?? (typeof input?.artifactDirectoryPath === "string" ? join(input.artifactDirectoryPath, ".system_generated", "logs", "transcript.jsonl") : undefined);
  if (runner !== "claude") return pendingForRunner(runner, transcriptPath, root);
  // C76 P1: a wait that runs after the signing step's printout, whose command only the final text shows, is the expected shape, not the "shown, no wait after it" one.
  const running = proofNamesWithRunningWaitAfterSigningStep(transcriptPath, root);
  return [...pendingSigningWithoutWait(transcriptPath, root).filter((entry) => !running.has(entry.proofName)), ...pendingFinalTextWithoutCommand(transcriptPath, root)];
}

const blockKey = (entry) => entry.blockKey ?? entry.proofName;

/** Pure decision: the block output for the first pending proof not yet blocked, or null. */
export function decideStop({ input, root, blocked = [], runner = "claude" }) {
  if (input?.stop_hook_active === true) return null;
  const pending = pendingProofs({ input, root, runner });
  const entry = pending.find((candidate) => !blocked.includes(blockKey(candidate)));
  return entry === undefined ? null : { entry, reason: blockReason(entry, root, runner) };
}

async function readInput() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_INPUT_BYTES) return {};
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}

if (isDirectInvocation(import.meta.url)) {
  try {
    const input = await readInput();
    const root = [input?.cwd, process.env.CLAUDE_PROJECT_DIR].find((value) => typeof value === "string" && value.trim() !== "") ?? process.cwd();
    const runnerArgument = process.argv[process.argv.indexOf("--runner") + 1];
    const runner = process.argv.includes("--runner") && RUNNERS.has(runnerArgument) ? runnerArgument : "claude";
    const sessionValue = runner === "claude" ? input?.session_id : nativeHookSessionId(input, {});
    const sessionId = typeof sessionValue === "string" && SESSION_ID.test(sessionValue) ? sessionValue : null;
    // Like the other Stop hooks: a repository outside Pipeline governance is left untouched (no marker, no block).
    if (sessionId !== null && observeGovernanceScope({ rootDir: root }).requiresEnforcement) {
      const marker = markerPath(root, sessionId, runner);
      const blocked = readMarker(marker);
      const decided = decideStop({ input, root, blocked, runner });
      if (decided !== null && writeMarker(marker, [...blocked, blockKey(decided.entry)])) {
        process.stdout.write(`${JSON.stringify({ decision: "block", reason: decided.reason })}\n`);
        process.exit(0);
      }
      // C73 R2: the marker only serves a proof that is still pending. Once nothing is pending (the wait started or the proof landed) it is removed, so no file is left in the project to dirty the tree.
      // The host's own continuation (`stop_hook_active`) never spends it, and a fault in the check reads as "pending unknown" only through an empty list, which at worst lets one more block happen.
      if (decided === null && blocked.length > 0 && input?.stop_hook_active !== true && pendingProofs({ input, root, runner }).length === 0) rmSync(marker, { force: true });
    }
  } catch {
    // A faulty check never holds a turn.
  }
  process.stdout.write("{}\n");
  process.exit(0);
}
