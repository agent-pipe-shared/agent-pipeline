// SPDX-License-Identifier: SUL-1.0
/**
 * The last thing a Goldfish SubagentStop does: one private record of how the stop ended, read by scripts/wait-host-commit.mjs. A Claude Elephant gets the child's hand-back
 * before the stop commits, and Claude Code's "Agent finished" notice starts no turn (0 of 32 in one measured run), so nothing else tells it that the stop is over. The record
 * is written after the host commit, the dispatch record and the integration, so a reader that sees it can start the next step without meeting the stop hook.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
    return earlier?.schema === SCHEMA && (earlier.code === "NGHF-NOOP-RECORDED" || (typeof earlier.commit === "string" && earlier.code === "NGHF-AUTHORED-RECORD-VERIFIED"));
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
    const followUps = ["authored-commit-recorded", "no-op-recorded"].includes(result?.status) ? cleanFollowUps(result.followUps) : [];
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

/**
 * C73 G12a (1): the durable release-pending marker. The host commit of a stop has landed, but its terminal release (the registry writes after it) can still be lost: a lock held past the
 * stop's wait budget, the hook's time spent, a hook ended by the host. Until that release is written the stop's own post-commit receipt sits in the native namespace while its registry
 * member is armed, so the registry reports namespace drift to every sibling stop and every new dispatch. The marker names exactly what a later process needs to finish that release (the
 * public references the terminal inspection re-reads and verifies); it lives BESIDE the native namespace (a file inside it would itself be drift), is written before the release is
 * attempted and removed when it completed. It proves nothing by itself: the finisher still requires the landed commit and re-verifies every reference.
 */
/** The finisher of a lost release, registered by the finalizer (which owns the terminal handles) and called by the terminal prepare and the concurrent commit; null until that module is loaded. This module is a leaf, so every user may import it. */
export const lostReleaseHooks = { finish: null };
const RELEASE_PENDING_SCHEMA = "pipeline.native-goldfish-release-pending.v1";
const SHA_HEX = /^[0-9a-f]{64}$/u, TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u, PUBLIC_TARGET = /^evidence\/[A-Za-z0-9._:-]+\.json$/u;
const releasePendingDirectory = (commonDir) => join(commonDir, "agent-pipeline", "run", "native-goldfish-release-pending");
const publicRef = (ref) => ref !== null && typeof ref === "object" && PUBLIC_TARGET.test(ref.target ?? "") && SHA_HEX.test(ref.sha256 ?? "");
function validReleasePending(value) {
  return value?.schema === RELEASE_PENDING_SCHEMA && SHA_HEX.test(value.pendingSha256 ?? "") && SHA_HEX.test(value.observationSha256 ?? "") && TOKEN.test(value.dispatchId ?? "")
    && typeof value.commit === "string" && /^[0-9a-f]{40,64}$/u.test(value.commit) && ["claude", "codex"].includes(value.runner) && TOKEN.test(value.sessionId ?? "") && TOKEN.test(value.toolUseId ?? "")
    && publicRef(value.published) && publicRef(value.terminalAssociation) && ["releasing", "lost"].includes(value.state) && Number.isSafeInteger(value.pid) && value.pid > 0;
}
/**
 * A marker is `releasing` while the stop that wrote it is still making its release (written before the first registry write, so a hook ended by the host leaves it) and `lost` once that
 * release raised. A finisher may act on `lost`, and on `releasing` only when its stop process is gone: acting on a live release would race it for the same terminal record.
 */
export function releasePendingIsFinishable(marker, { alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; } } } = {}) {
  return marker?.state === "lost" || (marker?.state === "releasing" && !alive(marker.pid));
}
/** Never throws; false when the marker could not be written (the stop then behaves as before this marker existed). */
export function writeNativeGoldfishReleasePending({ commonDir, marker, now = () => new Date() } = {}) {
  try {
    const value = { schema: RELEASE_PENDING_SCHEMA, ...marker, recordedAt: now().toISOString() };
    if (typeof commonDir !== "string" || !validReleasePending(value)) return false;
    const directory = releasePendingDirectory(commonDir), path = join(directory, `release-pending-${value.pendingSha256}.json`), temporary = `${path}.tmp`;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    renameSync(temporary, path);
    return true;
  } catch { return false; }
}
/** The valid markers (at most 16, oldest first); a damaged or foreign file is skipped. Never throws. */
export function listNativeGoldfishReleasePending({ commonDir } = {}) {
  try {
    const directory = releasePendingDirectory(commonDir), rows = [];
    for (const name of readdirSync(directory).filter((entry) => /^release-pending-[0-9a-f]{64}\.json$/u.test(entry)).sort().slice(0, 16)) {
      try { const value = JSON.parse(readFileSync(join(directory, name), "utf8")); if (validReleasePending(value) && name === `release-pending-${value.pendingSha256}.json`) rows.push(value); } catch { /* skipped */ }
    }
    return rows.sort((a, b) => String(a.recordedAt).localeCompare(String(b.recordedAt)));
  } catch { return []; }
}
export function clearNativeGoldfishReleasePending({ commonDir, pendingSha256 } = {}) {
  try { if (SHA_HEX.test(pendingSha256 ?? "")) rmSync(join(releasePendingDirectory(commonDir), `release-pending-${pendingSha256}.json`), { force: true }); return true; } catch { return false; }
}

/** The exact command for the launch notice, or null when a path cannot be quoted the one way both Bash and PowerShell read alike. */
export function hostCommitWaitCommand({ root, dispatchId, after, pluginRoot = dirname(dirname(fileURLToPath(import.meta.url))) } = {}) {
  const script = join(pluginRoot, "scripts", "wait-host-commit.mjs");
  if (typeof root !== "string" || root === "" || `${script}${root}`.includes("'") || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(dispatchId ?? "")) return null;
  return `node '${script}' --root '${root}' --dispatch ${dispatchId} --after ${after}`;
}
