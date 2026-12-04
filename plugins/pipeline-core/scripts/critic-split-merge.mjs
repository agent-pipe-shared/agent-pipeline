#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * G20-72 (candidate 20e, AC-108): merge the verdicts of the module Critics of one split review round into the one verdict the session finalizer takes.
 *
 * Usage: node critic-split-merge.mjs --root <repo> --packet <packetId> [--out <merged verdict file>]
 *    or: node critic-split-merge.mjs --root <repo> --split <split file> --child <entryId>=<verdict file> [--child ...] [--out <merged verdict file>]
 *
 * `--partial` (either form, no value; C66 TF1): merge only the USABLE children; every entry without a usable return is listed in `unreviewedEntries` (entry id and paths) and the merged verdict is
 * never a pass. At least one usable child is required. Without it a missing or unusable child refuses as before.
 *
 * `--packet` reads the admitted split and every child's verdict from the packet's Source return records, so no verdict is copied by hand (candidate 21b). The second form is for a
 * child that has no Source return.
 *
 * The split is the object `critic-dispatch-preflight.mjs` printed (the file may also be the whole printed result, which holds it under `split`); each child file is the JSON a
 * module Critic returned, verbatim. Pure JSON in, JSON out: stdout `{ schema, status: "merged", verdictSha256, verdict, verdictPath }`; a refusal prints one line
 * `{ schema, status: "rejected", code, message }` on stderr and exits 1 (codes CSM-*, each message ends in its repair). `--out` creates the file exclusively. The finalizer does not
 * trust this script: it re-derives the merge from the child Source returns, so a merged verdict that differs from the returned children is refused at finalize.
 * All files are repository-relative regular files (no symlink, at most 1 MiB).
 */
import { closeSync, lstatSync, openSync, readFileSync, realpathSync, writeSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { criticNoRecordRoute, repairGrantCommandLine } from "../lib/dispatch-budget-notice.mjs";
import { criticSplitDigest, mergeSplitVerdicts } from "../lib/critic-split.mjs";
import { roundCloseCommand } from "../lib/critic-round.mjs";
import { CRITIC_PO_EXCEPTION_KIND, verifyClearedCriticPoException } from "../lib/critic-po-exception.mjs";
import { readPrivateApprovals, resolveCriticalApprovalCommonDir } from "../lib/critical-action-authorization.mjs";
import { describeCriticStopNote, readAdmittedSplit, readCriticReturnProblems, readCriticSplitSourceReturns, readCriticStopNote, settleSplitReturns } from "../lib/critic-source-return.mjs";

export const CRITIC_SPLIT_MERGE_RESULT_SCHEMA = "pipeline.critic-split-merge-result.v1";
const MAX_BYTES = 1024 * 1024;
const USAGE = "node critic-split-merge.mjs --root <repo> --packet <packetId> [--out <merged verdict file>], or --root <repo> --split <split file> --child <entryId>=<verdict file> (one per entry) [--out <merged verdict file>]";

class MergeUsageError extends Error { constructor(message, code = "CSM-USAGE") { super(message); this.code = code; } }

/** The admitted split and the children of a packet, read from its Source return records. The finalizer repeats this derivation; nothing here grants anything. */
function childrenFromPacket(root, packetId) {
  const common = spawnSync("git", ["-C", root, "rev-parse", "--git-common-dir"], { encoding: "utf8" });
  if (common.status !== 0) throw new MergeUsageError(`the Git directory of the repository could not be read; repair: ${USAGE}`);
  const packetsRoot = join(resolve(root, common.stdout.trim()), "agent-pipeline", "critic-packets");
  let records = [];
  try { records = readCriticSplitSourceReturns({ controlRoot: packetsRoot, packetId }); } catch { records = []; }
  const problems = problemText(readCriticReturnProblems({ controlRoot: packetsRoot, packetId }));
  if (records.length === 0) throw new MergeUsageError(`packet ${JSON.stringify(String(packetId).slice(0, 40))} holds no Critic Source return${problems};${describeCriticStopNote(readCriticStopNote({ controlRoot: packetsRoot }))} repair:${criticNoRecordRoute({ scriptPath: join(dirname(fileURLToPath(import.meta.url)), "dispatch-budget-grant.mjs"), rootDir: root, closeLine: roundCloseCommand({ root, packetId }) })} The hand-fed form (--split <split file> and one --child <entryId>=<verdict file> per entry) labels the verdict caller-authored`, "CSM-PACKET-NO-RECORDS");
  const digests = new Set(records.map((record) => record?.splitSha256));
  const split = digests.size === 1 ? readAdmittedSplit(join(packetsRoot, packetId), [...digests][0]) : undefined;
  if (split === undefined) throw new MergeUsageError(`the Source returns of packet ${packetId} do not bind one admitted split; repair: pass --split <split file> and one --child <entryId>=<verdict file> per entry`, "CSM-PACKET-SPLIT");
  // CGR-09: a resumed child's later return replaces its earlier one; C33-T29: so does a fresh Critic's return an earlier UNUSABLE one (the same shared function the finalizer calls);
  // two different children for one entry, the earlier one usable, still reach the merge as duplicates and are refused there.
  // C75-B R-1: the runner the packet was admitted on (packet.json `route.runner`, null when unreadable) decides which repair route the refusal names.
  let runner = null;
  try { const named = JSON.parse(readFileSync(join(packetsRoot, packetId, "packet.json"), "utf8"))?.route?.runner; runner = typeof named === "string" ? named : null; } catch { runner = null; }
  return { split, problems, runner, children: settleSplitReturns(records, split).map((record) => ({ entryId: record.entryId, verdict: record.verdict })) };
}

/** C23: the recorded reasons as one clause of a refusal; empty when no Critic left one. The step they call for is `missingChildRoute`. */
function problemText(problems) {
  return problems.length === 0 ? "" : `. A Critic of this round returned without a record because ${problems.slice(0, 3).join("; and ")}`;
}

/**
 * C33-FR3: the route that runs today for a split round with a child that has no Source return. A returned Critic cannot be sent a correction (the budget guard refuses every resume
 * message that is not the generated grant text of its recorded grant), so the only way to a record is a fresh Critic with the unchanged briefing. The PO acknowledgement of
 * `approve-critic-acknowledgement` is for a packet that holds NO Source return at all (session-critic-finalizer.mjs splitOriginGate); a packet with some records refuses at finalize
 * (SCF-SPLIT-CHILD-MISSING), so no acknowledgement closes a partial round. The packet route only: the hand-fed route may hold no record at all.
 */
const MISSING_CHILD_ROUTE_TAIL = " Where the repair does not apply (or on a runner without the budget guard), the route that runs everywhere is to start a fresh Critic for each missing entry with its unchanged briefing and merge again; approve-critic-acknowledgement does not close a partial round, it applies only when the packet holds no Source return at all";
// C66 TF1 (2): the alternative to another Critic run for an entry that has no usable return: merge the usable children (the finalizer takes that round as round 1; every entry without a usable return is recorded as unreviewed and enters the next delta round).
const PARTIAL_ROUTE = " Or merge only the usable children with --partial: each entry without a usable return is recorded as unreviewed and is reviewed in the next delta round; that round is never a pass. The finalize request then carries acceptPartial: true.";
const FREE_TEXT_REFUSED =". A returned Critic cannot be sent a correction in free text (DISPATCH-BUDGET-CRITIC-RESUME-NOT-GENERATED: the budget guard refuses every message to a Critic that is not generated).";

/**
 * C75-B R-1 (links 1-2 of the cascade): the repair route of the runner the packet was admitted on. Codex and Antigravity have no per-agent budget counter, so the grant and the resume message are not offered at all there;
 * the one route is the declared retry. Claude (and a packet whose runner cannot be read, and the hand-fed form) keeps `repairRoute`, which names both routes by runner.
 */
function repairRouteFor(code, root, runner) {
  if (runner !== "codex" && runner !== "antigravity") return repairRoute(code, root);
  return ` Repair route on ${runner} (no per-agent budget counter, so no grant and no resume message): start a fresh Critic for that entry with its unchanged briefing, tell it to begin trajectory_evidence with "scope:<entry id> attempt:2" (the library message above names the exact marker), and merge again; its return replaces the earlier attempt.`;
}

/**
 * C33-CRR1 (PO 2026-11-20): the generated repair resume of ONE Critic whose final message failed the verdict schema. The grant carries the code as its reason (closed set in
 * lib/dispatch-budget-notice.mjs), the budget guard admits exactly the text the grant prints, and a Critic gets at most one such repair. It does not apply to a Critic that stopped
 * with no final message at all, nor to one that already had its repair: those get a fresh Critic. The command names `<agent id of that Critic>` where only the Critic's own record knows it.
 */
function repairRoute(code, root) {
  const grantScript = join(dirname(fileURLToPath(import.meta.url)), "dispatch-budget-grant.mjs");
  // C75 GW-16 (greenfield 070_15, Antigravity): the grant needs the per-agent budget counter only a Claude dispatch has; on Codex and Antigravity it is
  // refused `agent-counter-missing`. The merge does not know the runner, so the text names both routes by runner.
  return ` Repair route on Claude, once per Critic: run ${repairGrantCommandLine({ scriptPath: grantScript, rootDir: root, code })}, then send the generated text printed by the grant result with SendMessage to that same Critic, and merge again after it has answered. On Codex and Antigravity (no per-agent budget counter, so no grant), and on Claude for a Critic that stopped with no final message at all or that already had its repair: start a fresh Critic for that entry with its unchanged briefing and merge again.`;
}

function repoFile(root, given, label) {
  if (typeof given !== "string" || given === "") throw new MergeUsageError(`${label} must be a repository-relative path; repair: ${USAGE}`);
  // C66 WP-7 (greenfield F8): an absolute path that lies inside the repository is converted, then the containment check below applies as before; one outside it is still refused.
  const path = isAbsolute(given) ? relative(root, given) : given;
  if (isAbsolute(path)) throw new MergeUsageError(`${label} must stay inside the repository; repair: ${USAGE}`);
  const target = resolve(root, path);
  const inside = relative(root, target);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) throw new MergeUsageError(`${label} must stay inside the repository; repair: ${USAGE}`);
  return target;
}
function readJsonFile(root, path, label) {
  const target = repoFile(root, path, label);
  let info;
  try { info = lstatSync(target); } catch { throw new MergeUsageError(`${label} could not be read; repair: ${USAGE}`); }
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) throw new MergeUsageError(`${label} must be a regular file of at most 1 MiB; repair: ${USAGE}`);
  try { return JSON.parse(readFileSync(target, "utf8")); } catch { throw new MergeUsageError(`${label} is not JSON; repair: ${USAGE}`); }
}

/** What follows the library message of a refusal: the repair route of the two schema codes; the packet route also names the problems and the fresh-Critic and acknowledgement facts. */
function mergeRepairSuffix(code, input, root, cause) {
  if (cause === "briefing-violation") return ""; // C66 WP-7: the library message already names the repair (briefing, then rerun of that entry); a resume cannot fix a defective briefing
  if (code === "CSM-CHILD-MISSING") return input.problems !== undefined ? `${input.problems}${FREE_TEXT_REFUSED}${repairRouteFor(code, root, input.runner)}${MISSING_CHILD_ROUTE_TAIL}${PARTIAL_ROUTE}` : `${repairRouteFor(code, root, input.runner)}${PARTIAL_ROUTE}`;
  if (code === "CSM-CHILD-INVALID" || code === "CSM-CHILD-OUT-OF-SCOPE") return repairRouteFor(code, root, input.runner);
  return "";
}

/** Pure-ish entry for tests and the CLI: parse argv, read the files, merge, optionally write. Returns `{ exitCode, stdout, stderr }`. */
export function runCriticSplitMergeCli(argv) {
  // C32 (Codex greenfield report): a lone --help prints the usage and exits zero, like the other scripts of the close.
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) return { exitCode: 0, stdout: `Usage: critic-split-merge.mjs --root <repo> --packet <packetId> [--out <merged verdict file>]\n       critic-split-merge.mjs --root <repo> --split <split file> --child <entryId>=<verdict file> [--child ...] [--out <merged verdict file>]\nMerges the verdicts of the module Critics of one split round into the verdict the session finalizer takes; --packet reads each child's Source return, so no verdict is copied by hand. --out creates the file exclusively.\n`, stderr: "" };
  try {
    const flags = { child: [] };
    for (let index = 0; index < argv.length; index += 2) {
      const flag = argv[index], value = argv[index + 1];
      // C66 TF1 (2): `--partial` is the one flag without a value.
      if (flag === "--partial") {
        if (flags.partial === true) throw new MergeUsageError(`--partial was given twice; repair: ${USAGE}`);
        flags.partial = true;
        index -= 1;
        continue;
      }
      if (!["--root", "--packet", "--split", "--child", "--out", "--po-exception"].includes(flag) || typeof value !== "string") throw new MergeUsageError(`unknown or valueless argument ${JSON.stringify(String(flag).slice(0, 40))}; repair: ${USAGE}`);
      if (flag === "--child") flags.child.push(value);
      else if (Object.hasOwn(flags, flag.slice(2))) throw new MergeUsageError(`${flag} was given twice; repair: ${USAGE}`);
      else flags[flag.slice(2)] = value;
    }
    if (flags.packet !== undefined && (flags.split !== undefined || flags.child.length > 0)) throw new MergeUsageError(`--packet takes no --split or --child; repair: ${USAGE}`);
    if (flags.root === undefined || (flags.split === undefined && flags.packet === undefined)) throw new MergeUsageError(`--root and either --packet or --split are required; repair: ${USAGE}`);
    const root = realpathSync(resolve(flags.root));
    const input = flags.packet !== undefined ? childrenFromPacket(root, flags.packet) : (() => {
      const given = readJsonFile(root, flags.split, "--split");
      const split = given !== null && typeof given === "object" && !Array.isArray(given) && typeof given.split === "object" && given.split !== null ? given.split : given;
      const children = flags.child.map((spec) => {
        const at = spec.indexOf("=");
        if (at <= 0) throw new MergeUsageError(`--child takes <entryId>=<verdict file>; repair: ${USAGE}`);
        return { entryId: spec.slice(0, at), verdict: readJsonFile(root, spec.slice(at + 1), `--child ${spec.slice(0, at)}`) };
      });
      return { split, children };
    })();
    // C33A: `--po-exception <request file>` (with --packet only) takes the PO's verified exception for the named entries in place of their missing child verdicts.
    let exception = null;
    if (flags["po-exception"] !== undefined) {
      if (flags.packet === undefined) throw new MergeUsageError(`--po-exception needs --packet; repair: ${USAGE}`, "CPE-USAGE");
      const request = readJsonFile(root, flags["po-exception"], "--po-exception");
      const cleared = verifyClearedCriticPoException({ intentSha256: request?.intentSha256, packetId: flags.packet, envelopes: readPrivateApprovals(resolveCriticalApprovalCommonDir(root), CRITIC_PO_EXCEPTION_KIND) });
      if (!cleared.ok) throw new MergeUsageError(`${cleared.code}: ${cleared.message}; repair: the PO clears the exception request again (session-critic-finalizer.mjs po-exception-finalize), or run a Critic for the entries`, cleared.code);
      if (cleared.request.scope.kind !== "entries" || cleared.request.scope.splitSha256 !== criticSplitDigest(input.split)) throw new MergeUsageError("the PO exception does not name entries of this packet's admitted split; repair: write the exception request for scope entries of this packet", "CPE-SCOPE");
      exception = { entries: cleared.request.scope.entries };
    }
    const merged = mergeSplitVerdicts(input.split, input.children, exception, flags.partial === true ? { partial: true } : null);
    // C73 S4b (4): on the packet route a child without a record, with no recorded return problem anywhere in the packet, is a Critic that has not returned yet: pending (exit 3, nothing rejected).
    // A Critic that returned without a record left a problem note, so it stays CSM-CHILD-MISSING with its repair route.
    if (!merged.ok && merged.code === "CSM-CHILD-MISSING" && flags.packet !== undefined && flags["po-exception"] === undefined && flags.partial !== true && input.problems === "" && input.children.length > 0) {
      const returned = new Set(input.children.map((child) => child.entryId));
      const pendingEntries = (Array.isArray(input.split?.entries) ? input.split.entries : []).map((entry) => entry.id).filter((id) => !returned.has(id));
      if (pendingEntries.length > 0) {
        return { exitCode: 3, stderr: "", stdout: `${JSON.stringify({ schema: CRITIC_SPLIT_MERGE_RESULT_SCHEMA, status: "pending", code: "CSM-CHILD-PENDING", pendingEntries,
          message: `the Critic of entr${pendingEntries.length === 1 ? "y" : "ies"} ${pendingEntries.join(", ")} has not returned yet (no Source return and no recorded return problem); wait for it to finish and merge again. If no Critic of ${pendingEntries.length === 1 ? "that entry" : "those entries"} still runs, start a fresh Critic for ${pendingEntries.length === 1 ? "it" : "each"} with the unchanged briefing, or merge the usable children with --partial` })}\n` };
      }
    }
    if (!merged.ok) return { exitCode: 1, stdout: "", stderr: `${JSON.stringify({ schema: CRITIC_SPLIT_MERGE_RESULT_SCHEMA, status: "rejected", code: merged.code, message: `${merged.message}${mergeRepairSuffix(merged.code, input, root, merged.cause)}` })}\n` };
    if (flags.out !== undefined) {
      const out = repoFile(root, flags.out, "--out");
      let fd;
      try { fd = openSync(out, "wx", 0o644); } catch { throw new MergeUsageError(`--out must name a new file in an existing directory of the repository; repair: ${USAGE}`); }
      try { writeSync(fd, `${JSON.stringify(merged.verdict)}\n`); } finally { closeSync(fd); }
    }
    return { exitCode: 0, stderr: "", stdout: `${JSON.stringify({ schema: CRITIC_SPLIT_MERGE_RESULT_SCHEMA, status: "merged", verdict: merged.verdict, ...(merged.unreviewed === undefined ? {} : { unreviewedEntries: merged.unreviewed }), ...(merged.superseded === undefined ? {} : { supersededAttempts: merged.superseded }),
      verdictSha256: createHash("sha256").update(`${JSON.stringify(merged.verdict, null, 2)}\n`).digest("hex"), verdictPath: flags.out ?? null })}\n` };
  } catch (error) {
    const code = error instanceof MergeUsageError ? error.code : "CSM-INTERNAL";
    return { exitCode: 1, stdout: "", stderr: `${JSON.stringify({ schema: CRITIC_SPLIT_MERGE_RESULT_SCHEMA, status: "rejected", code, message: error instanceof MergeUsageError ? error.message : `the merge could not run; repair: ${USAGE}` })}\n` };
  }
}

/**
 * C73 S4b (4): the merge as the round command (critic-round close) calls it: a pending merge (exit 3) is read there as one typed refusal, so `close` prints which entries still wait
 * instead of an unreadable result. Every other result passes through unchanged.
 */
export function runCriticSplitMergeForRound(argv) {
  const result = runCriticSplitMergeCli(argv);
  if (result.exitCode !== 3) return result;
  let body = null;
  try { body = JSON.parse(result.stdout); } catch { body = null; }
  if (body?.status !== "pending") return result;
  return { exitCode: 1, stdout: "", stderr: `${JSON.stringify({ schema: CRITIC_SPLIT_MERGE_RESULT_SCHEMA, status: "rejected", code: body.code, message: body.message })}\n` };
}

if (isDirectInvocation(import.meta.url)) {
  const result = runCriticSplitMergeCli(process.argv.slice(2));
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
