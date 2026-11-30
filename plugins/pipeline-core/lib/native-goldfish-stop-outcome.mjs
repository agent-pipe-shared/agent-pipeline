// SPDX-License-Identifier: SUL-1.0
/**
 * The last thing a Goldfish SubagentStop does: one private record of how the stop ended, read by scripts/wait-host-commit.mjs. A Claude Elephant gets the child's hand-back
 * before the stop commits, and Claude Code's "Agent finished" notice starts no turn (0 of 32 in one measured run), so nothing else tells it that the stop is over. The record
 * is written after the host commit, the dispatch record and the integration, so a reader that sees it can start the next step without meeting the stop hook.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStrictJson } from "./governance-event.mjs";
import { NATIVE_GOLDFISH_RETURN_SCHEMA } from "./native-goldfish-host-return.mjs";

const SCHEMA = "pipeline.native-goldfish-stop-outcome.v1";
const MESSAGE_LIMIT = 2_000;
const pathOf = (commonDir, dispatchId) => join(commonDir, "agent-pipeline", "run", "native-goldfish-host-diagnostics", `stop-outcome-${createHash("sha256").update(dispatchId).digest("hex").slice(0, 32)}.json`);

// Candidate 33 (T28): a replayed SubagentStop finds the pending state consumed (NGHF-PENDING-UNAVAILABLE) or the receipt present (NGHF-RECEIPT-EXISTS). Neither is a
// second delivery, so neither may replace the record of the stop that committed: the waiter would answer stop-failed for a delivery that is committed.
const REPLAY_CODES = new Set(["NGHF-PENDING-UNAVAILABLE", "NGHF-RECEIPT-EXISTS"]);
function replayOfCommittedStop(path, result) {
  if (!REPLAY_CODES.has(result?.code) || typeof result?.commit === "string") return false;
  try {
    const earlier = JSON.parse(readFileSync(path, "utf8"));
    return earlier?.schema === SCHEMA && typeof earlier.commit === "string" && earlier.code === "NGHF-AUTHORED-RECORD-VERIFIED";
  } catch { return false; }
}

/**
 * C71 O2: the follow-ups of a committed return (at most 10 non-blank strings of at most 500 characters, white space collapsed as the committed record's log notes are), or []. The key is
 * additive: it is written only when the list is not empty, and a record without it reads as none.
 */
export const FOLLOW_UPS_MAX = 10, FOLLOW_UP_MAX_CHARS = 500;
export function cleanFollowUps(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((entry) => typeof entry === "string").map((entry) => entry.replace(/[\s\0]+/gu, " ").trim()).filter((entry) => entry !== "").slice(0, FOLLOW_UPS_MAX).map((entry) => entry.slice(0, FOLLOW_UP_MAX_CHARS));
}

/**
 * C72 W5-B (item 7a, checkpoint half): a checkpoint writes no stop-failure record, so its hand-back (the child's return-contract text) rides in this record. Only a text that is within the
 * bound, contains the return schema and parses as strict JSON naming THIS dispatch is stored (a cut-off contract would no longer be one); a checkpoint record is the only kind that keeps one.
 */
export const OUTCOME_HANDBACK_MAX_CHARS = 16_384;
function contractNaming(dispatchId, text) {
  if (typeof text !== "string" || text === "" || text.length > OUTCOME_HANDBACK_MAX_CHARS || !text.includes(NATIVE_GOLDFISH_RETURN_SCHEMA)) return false;
  try { const value = parseStrictJson(text); return value?.schema === NATIVE_GOLDFISH_RETURN_SCHEMA && value.dispatchId === dispatchId; } catch { return false; }
}

/** Never throws: a record that cannot be written leaves the waiter on its timeout, and the stop itself is not affected. `handback` is one candidate text or a list of them (the first valid one counts). */
export function writeNativeGoldfishStopOutcome({ commonDir, dispatchId, result, message, handback, now = () => new Date() } = {}) {
  try {
    if (typeof commonDir !== "string" || typeof dispatchId !== "string" || dispatchId === "") return false;
    const path = pathOf(commonDir, dispatchId), temporary = `${path}.tmp`;
    if (replayOfCommittedStop(path, result)) return true;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const followUps = result?.status === "authored-commit-recorded" ? cleanFollowUps(result.followUps) : [];
    const kept = result?.status === "checkpoint-recorded" ? [handback].flat().find((text) => contractNaming(dispatchId, text)) : undefined;
    writeFileSync(temporary, `${JSON.stringify({ schema: SCHEMA, dispatchId, status: result?.status ?? null, code: result?.code ?? null, commit: typeof result?.commit === "string" ? result.commit : null,
      ...(followUps.length > 0 ? { followUps } : {}),
      ...(kept === undefined ? {} : { handback: kept }),
      integration: result?.integration?.status ?? null,
      // C29 K-38 (Glossover): a refused integration named no code, so the waiter could not say why or whether a step was needed.
      integrationCode: typeof result?.integration?.code === "string" ? result.integration.code.slice(0, 120) : null,
      integrationReason: typeof result?.integration?.reason === "string" ? result.integration.reason.slice(0, 300) : null,
      sliceId: typeof result?.delivery?.sliceId === "string" ? result.delivery.sliceId.slice(0, 128) : null, message: String(message ?? "").slice(0, MESSAGE_LIMIT), observedAt: now().toISOString() })}\n`, { mode: 0o600 });
    renameSync(temporary, path);
    return true;
  } catch { return false; }
}

/** The record of this dispatch written at or after `after`, or null. `after` keeps the outcome of an earlier attempt under the same id from answering for this one. */
export function readNativeGoldfishStopOutcome({ commonDir, dispatchId, after } = {}) {
  try {
    const { handback, ...record } = JSON.parse(readFileSync(pathOf(commonDir, dispatchId), "utf8")); // the text is never handed to the general readers (C72 W5-B): readNativeGoldfishStopOutcomeHandback is its one reader
    if (record?.schema !== SCHEMA || record.dispatchId !== dispatchId) return null;
    return Date.parse(record.observedAt) >= Date.parse(after) ? record : null;
  } catch { return null; }
}

/** The hand-back text the checkpoint record of this dispatch (written at or after `after`) holds, validated again as on write, or null. Never throws. */
export function readNativeGoldfishStopOutcomeHandback({ commonDir, dispatchId, after } = {}) {
  try {
    const record = JSON.parse(readFileSync(pathOf(commonDir, dispatchId), "utf8"));
    if (record?.schema !== SCHEMA || record.dispatchId !== dispatchId || record.status !== "checkpoint-recorded" || !(Date.parse(record.observedAt) >= Date.parse(after))) return null;
    return contractNaming(dispatchId, record.handback) ? record.handback : null;
  } catch { return null; }
}

/** The exact command for the launch notice, or null when a path cannot be quoted the one way both Bash and PowerShell read alike. */
export function hostCommitWaitCommand({ root, dispatchId, after, pluginRoot = dirname(dirname(fileURLToPath(import.meta.url))) } = {}) {
  const script = join(pluginRoot, "scripts", "wait-host-commit.mjs");
  if (typeof root !== "string" || root === "" || `${script}${root}`.includes("'") || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(dispatchId ?? "")) return null;
  return `node '${script}' --root '${root}' --dispatch ${dispatchId} --after ${after}`;
}
