// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/publication-readback.mjs (candidate 33, slice C33-L3PR1); the script imports and re-exports it and keeps its CLI.
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { ensurePrivateDirectory } from "./private-boundary.mjs";
import { remoteCommit } from "./push-prepare-core.mjs";
import { resolveSecurityRemoteIdentity } from "./security-remote-identity.mjs";
import { PR_MERGE_METHODS } from "./pr-merge-core.mjs";
import { spawnSyncClosed } from "./sync-process.mjs";

export const PUBLICATION_READBACK_RECORD_SCHEMA = "pipeline.publication-readback.v1";
export const RESULT_SCHEMA = "pipeline.publication-readback-result.v1";
const HOST_ROUTE_CODES = new Set(["EPERM", "EACCES"]);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function git(root, args, deps = {}) {
  const spawn = deps.gitSpawn ?? spawnSyncClosed;
  const run = spawn("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: 1024 * 1024 });
  if (run?.error || run?.status !== 0) {
    const code = run?.error?.code;
    return { ok: false, hostRouteCause: HOST_ROUTE_CODES.has(code) ? code : null };
  }
  return { ok: true, value: String(run.stdout ?? "").trim() };
}

function recordsPath(root, deps = {}) {
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], deps);
  if (!common.ok) return { ok: false, hostRouteCause: common.hostRouteCause };
  return { ok: true, path: join(common.value, "agent-pipeline", "publication-readback", "records.jsonl") };
}

/** Reads and checks the whole chain. `damaged` names the first line that does not follow from the one before it. */
function readRecords(path) {
  if (!existsSync(path)) return { status: "empty", records: [], lastDigest: null };
  const lines = readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
  const records = [];
  let lastDigest = null;
  for (const [index, line] of lines.entries()) {
    let record;
    try { record = JSON.parse(line); } catch { return { status: "damaged", line: index + 1 }; }
    if (record?.schema !== PUBLICATION_READBACK_RECORD_SCHEMA || record.previousSha256 !== lastDigest) return { status: "damaged", line: index + 1 };
    records.push(record);
    lastDigest = sha256(line);
  }
  return { status: records.length === 0 ? "empty" : "read", records, lastDigest };
}

function appendLine(path, line) {
  ensurePrivateDirectory(dirname(path));
  const descriptor = openSync(path, "a", 0o600);
  try { writeSync(descriptor, `${line}\n`); fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

const refused = (code, reason, repair) => ({ exitCode: 1, result: { schema: RESULT_SCHEMA, status: "refused", code, reason, repair } });
function unreadableRepository(reason, hostRouteCause) {
  const repair = hostRouteCause
    ? `git could not run in this sandbox (${hostRouteCause}); retry from the host route outside the sandbox, or repair the repository and run this again`
    : "repair the repository, then run this again";
  return refused("PRB-REPOSITORY-UNREADABLE", reason, repair);
}
const lineFor = (record) => record?.prMerge
  ? `**PR Merge:** PR #${record.prMerge.prNumber} (${record.prMerge.headRef} -> ${record.prMerge.baseRef}, method: ${record.prMerge.mergeMethod}, remoteBranchDeleted: ${record.prMerge.remoteBranchDeleted}) on remote ${record.remote} holds ${record.remoteCommit.slice(0, 12)}, read back ${record.recordedAt} (${record.status}).`
  : `**Publication:** ${record.destination} on remote ${record.remote} holds ${record.remoteCommit.slice(0, 12)}, read back ${record.recordedAt} (${record.status}).`;
const DAMAGED_REPAIR = "Do not edit the file. Compare it with the remote by hand and report it; the record is append-only, so there is no repair command.";

/**
 * C75 M2 (R-20): `candidate` (a full commit id, optional) is the commit the push was meant to publish; HEAD when absent. `targetSha256` (optional) is the push-destination identity the
 * push was prepared for (the digest `resolveSecurityRemoteIdentity` derives, never the URL); a remote whose effective push URL no longer resolves to it is refused before anything is read or written.
 * @param {{root: string, remote: string, destination: string, candidate?: string, targetSha256?: string}} input `deps` ({ now, lsRemoteSpawn }) is for tests.
 */
export function recordPublicationReadback({ root, remote, destination, candidate, targetSha256 }, deps = {}) {
  const remotesRes = git(root, ["remote"], deps);
  if (!remotesRes.ok && remotesRes.hostRouteCause) return unreadableRepository("the Git directory could not be read", remotesRes.hostRouteCause);
  const remotes = String(remotesRes.ok ? remotesRes.value : "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (!remotes.includes(remote)) return refused("PRB-REMOTE-UNKNOWN", `this repository has no remote named "${remote}"`, "use a name from git remote");
  if (targetSha256 !== undefined) {
    const identity = resolveSecurityRemoteIdentity(root, remote);
    if (!identity.ok || identity.repositorySha256 !== targetSha256) return refused("PRB-TARGET-MISMATCH", `the effective push URL of remote "${remote}" does not resolve to the target this push was prepared for; nothing was read or written`, "check `git remote get-url --push <remote>` against the repository the push was approved for, report the difference to the PO and do not push again until it is resolved");
  }
  const headRes = candidate === undefined ? git(root, ["rev-parse", "--verify", "HEAD^{commit}"], deps) : git(root, ["rev-parse", "--verify", `${candidate}^{commit}`], deps);
  if (!headRes.ok && headRes.hostRouteCause) return unreadableRepository("HEAD or the Git directory could not be read", headRes.hostRouteCause);
  const head = headRes.ok ? headRes.value : null;
  if (candidate !== undefined && head !== candidate) return refused("PRB-CANDIDATE-UNKNOWN", "the named candidate is not a commit of this repository; nothing was written", "pass the full id of the commit that was pushed (git rev-parse HEAD at push time)");
  const pathRes = recordsPath(root, deps);
  if (head === null || !pathRes.ok) return unreadableRepository("HEAD or the Git directory could not be read", pathRes.hostRouteCause ?? headRes.hostRouteCause);
  const path = pathRes.path;
  const held = remoteCommit(root, remote, destination, deps);
  if (held === null) return refused("PRB-REMOTE-UNREADABLE", `the remote gave no single answer for ${destination}; nothing was written`, "check that the push really happened and that the remote is reachable, then run this again");
  const existing = readRecords(path);
  if (existing.status === "damaged") return refused("PRB-RECORDS-DAMAGED", `line ${existing.line} of the readback record does not follow from the line before it; nothing was written`, DAMAGED_REPAIR);
  const spawn = deps.gitSpawn ?? spawnSyncClosed;
  const ancestorRun = held !== head ? spawn("git", ["-C", root, "merge-base", "--is-ancestor", held, head], { shell: false, timeout: 15_000 }) : null;
  if (ancestorRun && HOST_ROUTE_CODES.has(ancestorRun.error?.code)) return unreadableRepository("Git commit ancestry could not be read", ancestorRun.error.code);
  const ancestor = ancestorRun !== null && !ancestorRun.error && ancestorRun.status === 0;
  const status = held === head ? "confirmed" : ancestor ? "local-ahead" : "differs";
  const last = existing.records.at(-1);
  const same = last !== undefined && last.remote === remote && last.destination === destination && last.head === head && last.remoteCommit === held && last.status === status;
  const record = same ? last : { schema: PUBLICATION_READBACK_RECORD_SCHEMA, recordedAt: (deps.now ?? (() => new Date()))().toISOString(), remote, destination, head, remoteCommit: held, status, previousSha256: existing.lastDigest };
  if (!same) appendLine(path, JSON.stringify(record));
  const meaning = status === "confirmed" ? "The remote holds HEAD." : status === "local-ahead" ? "The remote holds an ancestor of HEAD; the local commits after it are not published." : "The remote holds a commit that is not HEAD and not one of its ancestors: check what was pushed.";
  // A named candidate must BE on the remote: anything else is a failed readback (typed, with its repair), never a quiet success. Without one, local-ahead keeps its old meaning (exit 0).
  const failure = status === "confirmed" ? null : candidate !== undefined
    ? { code: "PRB-CANDIDATE-NOT-ON-REMOTE", repair: "the remote does not hold the pushed candidate: check that the push really happened and was not rejected, then run the push again unchanged, or report the difference to the PO" }
    : status === "differs" ? { code: "PRB-REMOTE-DIFFERS", repair: "the remote holds a commit that is neither HEAD nor its ancestor: fetch and compare it by hand, report it to the PO and do not push again before it is understood" } : null;
  return { exitCode: failure === null ? 0 : 1, result: { schema: RESULT_SCHEMA, status, record, unchanged: same, handoverLine: lineFor(record), target: { remote, destination, identity: targetSha256 === undefined ? "not-checked" : "matches-approved" }, ...(failure ?? {}),
    message: `${meaning} Recorded privately outside the working tree, so no commit is needed. Take handoverLine into the next handover you write anyway; never make a commit only for it, least of all after the freeze.` } };
}

export function inspectPublicationReadback({ root }, deps = {}) {
  const pathRes = recordsPath(root, deps);
  if (!pathRes.ok) return unreadableRepository("the Git directory could not be read", pathRes.hostRouteCause);
  const path = pathRes.path;
  const existing = readRecords(path);
  if (existing.status === "damaged") return refused("PRB-RECORDS-DAMAGED", `line ${existing.line} of the readback record does not follow from the line before it`, DAMAGED_REPAIR);
  const latest = existing.records.at(-1) ?? null;
  return { exitCode: 0, result: { schema: RESULT_SCHEMA, status: latest === null ? "no-record" : "read", count: existing.records.length, latest, ...(latest === null ? {} : { handoverLine: lineFor(latest) }) } };
}

const REF_RE = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const OID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

export function recordPrMergeReadback({ root, remote, headRef, baseRef, headCommit, mergeCommit, prNumber, mergeMethod, remoteBranchDeleted, mergedAt, targetSha256 }, deps = {}) {
  const remotesRes = git(root, ["remote"], deps);
  if (!remotesRes.ok && remotesRes.hostRouteCause) return unreadableRepository("the Git directory could not be read", remotesRes.hostRouteCause);
  const remotes = String(remotesRes.ok ? remotesRes.value : "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (!remotes.includes(remote)) return refused("PRB-REMOTE-UNKNOWN", `this repository has no remote named "${remote}"`, "use a name from git remote");
  if (targetSha256 !== undefined) {
    const identity = resolveSecurityRemoteIdentity(root, remote);
    if (!identity.ok || identity.repositorySha256 !== targetSha256) return refused("PRB-TARGET-MISMATCH", `the effective push URL of remote "${remote}" does not resolve to the approved target; nothing was read or written`, "check `git remote get-url --push <remote>` against the approved repository");
  }
  if (!REF_RE.test(headRef ?? "") || !REF_RE.test(baseRef ?? "") || headRef === baseRef
    || !OID_RE.test(headCommit ?? "") || !OID_RE.test(mergeCommit ?? "")
    || !Number.isSafeInteger(prNumber) || prNumber < 1 || !PR_MERGE_METHODS.includes(mergeMethod)
    || typeof remoteBranchDeleted !== "boolean" || (mergedAt !== undefined && mergedAt !== null && typeof mergedAt !== "string")) {
    return refused("PRB-PR-MERGE-INPUT-INVALID", "PR-merge readback inputs are incomplete or invalid; nothing was written", "pass valid PR number, refs, commits, method, and boolean delete flag");
  }
  const headRes = git(root, ["rev-parse", "--verify", `${headCommit}^{commit}`], deps);
  if (!headRes.ok && headRes.hostRouteCause) return unreadableRepository("HEAD or the Git directory could not be read", headRes.hostRouteCause);
  const head = headRes.ok ? headRes.value : null;
  if (head !== headCommit) return refused("PRB-CANDIDATE-UNKNOWN", "the named headCommit is not a commit of this repository; nothing was written", "pass the full commit id of the merged head commit");
  const pathRes = recordsPath(root, deps);
  if (!pathRes.ok) return unreadableRepository("the Git directory could not be read", pathRes.hostRouteCause);
  const path = pathRes.path;
  const held = remoteCommit(root, remote, baseRef, deps);
  if (held === null) return refused("PRB-REMOTE-UNREADABLE", `the remote gave no single answer for ${baseRef}; nothing was written`, "check that the merge completed and that the remote is reachable, then run this again");
  const existing = readRecords(path);
  if (existing.status === "damaged") return refused("PRB-RECORDS-DAMAGED", `line ${existing.line} of the readback record does not follow from the line before it; nothing was written`, DAMAGED_REPAIR);
  const status = held === mergeCommit ? "confirmed" : "differs";
  const prMerge = { prNumber, headRef, baseRef, headCommit, mergeCommit, mergeMethod, remoteBranchDeleted, mergedAt: mergedAt ?? null };
  const last = existing.records.at(-1);
  const same = last !== undefined && last.remote === remote && last.destination === baseRef && last.head === headCommit && last.remoteCommit === held && last.status === status && JSON.stringify(last.prMerge) === JSON.stringify(prMerge);
  const record = same ? last : { schema: PUBLICATION_READBACK_RECORD_SCHEMA, recordedAt: (deps.now ?? (() => new Date()))().toISOString(), remote, destination: baseRef, head: headCommit, remoteCommit: held, status, prMerge, previousSha256: existing.lastDigest };
  if (!same) appendLine(path, JSON.stringify(record));
  const failure = status === "confirmed" ? null : { code: "PRB-REMOTE-DIFFERS", repair: "the remote base ref does not hold the expected merge commit: fetch and inspect the remote before proceeding" };
  return { exitCode: failure === null ? 0 : 1, result: { schema: RESULT_SCHEMA, status, record, unchanged: same, handoverLine: lineFor(record), target: { remote, destination: baseRef, identity: targetSha256 === undefined ? "not-checked" : "matches-approved" }, ...(failure ?? {}),
    message: status === "confirmed" ? "The remote base branch holds the PR merge commit. Recorded privately outside the working tree." : "The remote base branch does not hold the expected PR merge commit." } };
}
