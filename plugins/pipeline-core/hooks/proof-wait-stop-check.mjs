#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Claude Stop hook (C72 W1-E1, PO tile B10; D1 "the agent does not notice my signature"): a turn must not end with a signing command shown to the PO and no wait
 * started after it. Measured in a Windows run: the wait was started before the reply carrying the command was in the transcript, the guard refused it, the agent then
 * printed the command and ended its turn without a wait, and the PO had to type "done". The transcript reader is the one the wait guard uses (lib/guard/po-commands.mjs),
 * so "shown" means a text block of the assistant, never a tool result or script output.
 *
 * The one case in which this hook holds a turn, and it never traps the session:
 *   - once per pending proof: the key is written to `.claude/.proof-wait-stop-<session_id>.json` BEFORE the block is emitted; a failed write, an unresolvable session id,
 *     an unreadable transcript or any fault emits nothing (a loop here would be worse than silence);
 *   - `stop_hook_active` (the host's own sign that a stop hook already continued this stop) never blocks again.
 * Output: `{"decision":"block","reason":...}` or nothing, exit 0 always.
 *
 * Claude only. Codex runs its Stop event through hooks/codex-hooks.json and Antigravity through hooks/antigravity-stop-hook.mjs; neither registers this check (named as a follow-up).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { pendingSigningWithoutWait } from "../lib/guard/po-commands.mjs";
import { commandText, proofWaitCommand } from "../lib/signed-proof-wait.mjs";

const MAX_INPUT_BYTES = 1024 * 1024;
const BLOCKED_LIMIT = 50;
const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/u;

export const markerPath = (root, sessionId) => join(root, ".claude", `.proof-wait-stop-${sessionId}.json`);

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
export function blockReason(entry, root) {
  const wait = entry.proofPath === null
    ? `the identical wait for ${entry.proofName} that the signing step printed (awaitSignature.waitAction), with --root and --proof set as printed`
    : commandText(proofWaitCommand(root, entry.proofPath));
  return `Pipeline: you showed the PO the signing command for ${entry.proofName} but started no wait for it after that, so the PO would have to come back and say "done" before anything continues. Ending the turn now is wrong: start the wait now, in this same turn, as a background shell call (run_in_background): ${wait}. Then end the turn. This is said once for this proof.`;
}

/** Pure decision: the block output for the first pending proof not yet blocked, or null. */
export function decideStop({ input, root, blocked = [] }) {
  if (input?.stop_hook_active === true) return null;
  const pending = pendingSigningWithoutWait(input?.transcript_path, root);
  const entry = pending.find((candidate) => !blocked.includes(candidate.proofName));
  return entry === undefined ? null : { entry, reason: blockReason(entry, root) };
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
    const sessionId = typeof input?.session_id === "string" && SESSION_ID.test(input.session_id) ? input.session_id : null;
    // Like the other Stop hooks: a repository outside Pipeline governance is left untouched (no marker, no block).
    if (sessionId !== null && observeGovernanceScope({ rootDir: root }).requiresEnforcement) {
      const marker = markerPath(root, sessionId);
      const blocked = readMarker(marker);
      const decided = decideStop({ input, root, blocked });
      if (decided !== null && writeMarker(marker, [...blocked, decided.entry.proofName])) {
        process.stdout.write(`${JSON.stringify({ decision: "block", reason: decided.reason })}\n`);
        process.exit(0);
      }
    }
  } catch {
    // A faulty check never holds a turn.
  }
  process.stdout.write("{}\n");
  process.exit(0);
}
