#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * C72 W2-K1 (B17, criterion AC-264): the Claude SubagentStop check of a Critic's verdict, the Critic-side twin of the Goldfish hand-back check
 * (hooks/native-goldfish-host.mjs, lib/native-goldfish-host-finalizer.mjs checkSubagentHandbackBeforeStop).
 *
 * A Critic that stops while exactly one claimed session packet of its runner awaits a verdict, and whose final message (else its own last hand-back) holds no verdict that satisfies the
 * verdict schema or that contradicts its own pass, is sent back ONCE with the GENERATED text of lib/dispatch-budget-notice.mjs (`criticVerdictStopText`), so control never returns to the
 * calling agent without a verdict (the calling agent would transcribe one and the receipt would say caller-authored). A valid verdict is kept privately in the packet directory
 * (`critic-return-capture-<digest>.json`, lib/critic-round.mjs `captureCriticReturn`) as the one input of the recovery mode of `critic-round close`; the Source return record itself is still issued
 * by native-goldfish-host.mjs, so nothing is sealed twice. Never writes outside the private packet directory, never blocks an unrelated stop, never blocks a second time
 * (an exclusive marker per child, and `stop_hook_active`), and every fault allows. Empty stdout allows; a block is `{ decision: "block", reason }` on stdout, exit 0.
 */
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { resolveGitCommonDir } from "../lib/po-key-directory.mjs";
import { captureCriticReturn, openPacketsOf } from "../lib/critic-round.mjs";
import { extractCriticVerdict } from "../lib/critic-source-return.mjs";
import { verdictPassContradiction } from "../lib/critic-split.mjs";
import { criticVerdictStopText } from "../lib/dispatch-budget-notice.mjs";
import { readSubagentHandbackMessage } from "../lib/native-goldfish-host-finalizer.mjs";

const CRITIC_TYPES = new Set(["critic", "critic-high-risk"]);
const bareType = (value) => (typeof value === "string" && value.startsWith("pipeline-core:") ? value.slice("pipeline-core:".length) : value);
const digest = (value) => createHash("sha256").update(value).digest("hex");

/**
 * @param {{ commonDir: string, input: object, readHandbackFn?: Function|null, nowMs?: number }} request
 * @returns {{ action: "allow"|"block", status: string, reason?: string, packetId?: string }}
 */
export function checkCriticVerdictAtStop({ commonDir, input, readHandbackFn = null, nowMs = Date.now() } = {}) {
  const allow = (status) => ({ action: "allow", status });
  try {
    if (input?.hook_event_name !== "SubagentStop" || !CRITIC_TYPES.has(bareType(input.agent_type))) return allow("not-applicable");
    if (typeof commonDir !== "string" || commonDir === "") return allow("unavailable");
    let text = input.last_assistant_message;
    let verdict = extractCriticVerdict(text);
    if (verdict === null && typeof readHandbackFn === "function") {
      const handback = readHandbackFn(input);
      if (handback?.ok === true) { text = handback.message; verdict = extractCriticVerdict(text); }
    }
    const contradiction = verdict === null ? null : verdictPassContradiction(verdict);
    if (verdict !== null && contradiction === null) return allow(`valid-${captureCriticReturn({ commonDir, runner: "claude", input, text, nowMs }).status}`);
    if (input.stop_hook_active === true) return allow("already-continued");
    const controlRoot = join(commonDir, "agent-pipeline", "critic-packets");
    if (!existsSync(controlRoot)) return allow("no-open-packet");
    const open = openPacketsOf(controlRoot, "claude");
    if (open.length !== 1) return allow(open.length === 0 ? "no-open-packet" : "ambiguous");
    const [target] = open;
    const child = typeof input.agent_id === "string" && input.agent_id !== "" ? input.agent_id.slice(0, 200) : "unknown";
    let fd;
    try { fd = openSync(join(target.packetDir, `verdict-stop-block-${digest(child)}.json`), "wx", 0o600); } catch (error) { if (error?.code === "EEXIST") return allow("already-reprompted"); throw error; }
    try { writeSync(fd, `${JSON.stringify({ atMs: nowMs })}\n`); } finally { closeSync(fd); }
    // A message that carries a fenced JSON block that does not satisfy the schema, or a verdict that contradicts its own pass, is INVALID; anything else is MISSING.
    const code = contradiction !== null || (typeof text === "string" && /^[ \t]*`{3,}(?:json)?[ \t]*$/imu.test(text) && /"findings"/u.test(text)) ? "CSM-CHILD-INVALID" : "CSM-CHILD-MISSING";
    return { action: "block", status: "reprompted", packetId: target.packetId, reason: criticVerdictStopText({ code }) };
  } catch { return allow("unavailable"); }
}

if (isDirectInvocation(import.meta.url)) {
  let input;
  try { input = JSON.parse(readFileSync(0, "utf8")); } catch { process.exit(0); }
  try {
    const commonDir = resolveGitCommonDir(process.env.CLAUDE_PROJECT_DIR ?? input?.cwd ?? process.cwd());
    const result = checkCriticVerdictAtStop({ commonDir, input, readHandbackFn: readSubagentHandbackMessage });
    if (result.action === "block") {
      process.stderr.write(`Critic verdict check: ${result.status}; the Critic is sent back once with the generated text.\n`);
      process.stdout.write(`${JSON.stringify({ decision: "block", reason: result.reason })}\n`);
    }
  } catch { /* every fault allows the stop */ }
  process.exit(0);
}
