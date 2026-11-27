#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Records the exact native Claude background-task output association after a
 * Bash or PowerShell PostToolUse event. This is a non-blocking observer: it
 * never interprets stdout, XML, transcript prose, or tool-input text as a task
 * id and emits no output-derived authority.
 *
 * C67 TS2 adds one display-only output: a pending signature's `poNow` sentence is shown to the PO as a systemMessage
 * (signatureSystemMessage below). It is text for the human, never an authority, never a block, and never read as a task id.
 */
import { readFileSync } from "node:fs";

import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { recordClaudeTaskOutputReadScope } from "../lib/claude-task-output-read-scope.mjs";

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

/** Register only a structured native PostToolUse background task result. */
export function processClaudeTaskOutputPostToolUse(input, { projectDir } = {}) {
  if (!object(input) || input.hook_event_name !== "PostToolUse"
    || !["Bash", "PowerShell"].includes(input.tool_name)) {
    return { status: "absent", code: "CTORS-HOOK-NOT-APPLICABLE" };
  }
  const response = input.tool_response;
  if (!object(response) || !Object.hasOwn(response, "backgroundTaskId")) {
    return { status: "absent", code: "CTORS-NO-BACKGROUND-TASK" };
  }
  const taskId = response.backgroundTaskId;
  const selectedProjectDir = projectDir ?? input.cwd;
  return recordClaudeTaskOutputReadScope({
    projectDir: selectedProjectDir,
    cwd: input.cwd,
    sessionId: input.session_id,
    transcriptPath: input.transcript_path,
    toolUseId: input.tool_use_id,
    taskId,
  });
}

const SIGNATURE_LEAD = "Signature needed - run this command in your own terminal:";
const SIGNATURE_MESSAGE_MAX = 4000;
const SIGNATURE_STDOUT_MAX = 1_000_000;

/** The stdout text of a Bash/PowerShell tool result: its `stdout` string, or the result itself when it is a string. */
function toolStdout(response) {
  if (typeof response === "string") return response;
  return object(response) && typeof response.stdout === "string" ? response.stdout : "";
}

/** The whole text as a JSON object, or the JSON object the text ends in (it starts at the last line that begins with `{`); null otherwise. */
function trailingJsonObject(stdout) {
  const text = stdout.trim();
  if (text === "" || text.length > SIGNATURE_STDOUT_MAX) return null;
  const starts = text.startsWith("{") ? [0] : [];
  const last = text.lastIndexOf("\n{");
  if (last >= 0) starts.push(last + 1);
  for (const start of starts) {
    try {
      const parsed = JSON.parse(text.slice(start));
      if (object(parsed)) return parsed;
    } catch { /* not JSON from here */ }
  }
  return null;
}

const carriesSignature = (value) => object(value) && typeof value.poNow === "string" && value.poNow.trim() !== "" && object(value.waitAction);

/**
 * C67 TS2 (AC-175; Claude Code swallowed the signing output): when a shell result is the awaitSignatureFields shape (a non-empty `poNow` beside `waitAction`),
 * at the top level or one object level down (awaitSignature, humanGate), returns the one text the PO is shown by the hook itself, independent of what the
 * agent relays: a fixed lead plus the poNow sentence verbatim, at most 4000 characters. Returns null for anything else; never throws.
 */
export function signatureSystemMessage(input) {
  try {
    if (!object(input) || input.hook_event_name !== "PostToolUse" || !["Bash", "PowerShell"].includes(input.tool_name)) return null;
    const parsed = trailingJsonObject(toolStdout(input.tool_response));
    if (parsed === null) return null;
    const found = [parsed, ...Object.values(parsed)].find(carriesSignature);
    return found === undefined ? null : `${SIGNATURE_LEAD}\n${found.poNow}`.slice(0, SIGNATURE_MESSAGE_MAX);
  } catch { return null; }
}

if (isDirectInvocation(import.meta.url)) {
  let input;
  try { input = JSON.parse(readFileSync(0, "utf8")); }
  catch { process.exit(0); }
  const projectDir = process.env.CLAUDE_PROJECT_DIR ?? input?.cwd ?? process.cwd();
  // Admission precedes input hardening and private-state writes.
  if (!observeGovernanceScope({ rootDir: projectDir }).requiresEnforcement) process.exit(0);
  try { processClaudeTaskOutputPostToolUse(input, { projectDir }); }
  catch { /* PostToolUse remains non-blocking; no private receipt means no read scope. */ }
  // The pending signature's sentence reaches the PO through the hook's own systemMessage; a failure here stays silent (exit 0).
  try {
    const systemMessage = signatureSystemMessage(input);
    if (systemMessage !== null) process.stdout.write(`${JSON.stringify({ systemMessage })}\n`);
  } catch { /* fail open */ }
}
