// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/publication-readback.mjs (candidate 33, slice C33-L3PR1); the script imports and re-exports it and keeps its CLI.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { ensurePrivateDirectory } from "./private-boundary.mjs";
import { remoteCommit } from "./push-prepare-core.mjs";

export const PUBLICATION_READBACK_RECORD_SCHEMA = "pipeline.publication-readback.v1";
export const RESULT_SCHEMA = "pipeline.publication-readback-result.v1";
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function git(root, args) {
  const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: 1024 * 1024 });
  return run.error || run.status !== 0 ? null : String(run.stdout).trim();
}

function recordsPath(root) {
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return common === null ? null : join(common, "agent-pipeline", "publication-readback", "records.jsonl");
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
const lineFor = (record) => `**Publication:** ${record.destination} on remote ${record.remote} holds ${record.remoteCommit.slice(0, 12)}, read back ${record.recordedAt} (${record.status}).`;
const DAMAGED_REPAIR = "Do not edit the file. Compare it with the remote by hand and report it; the record is append-only, so there is no repair command.";

/** @param {{root: string, remote: string, destination: string}} input `deps` ({ now, lsRemoteSpawn }) is for tests. */
export function recordPublicationReadback({ root, remote, destination }, deps = {}) {
  const remotes = String(git(root, ["remote"]) ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (!remotes.includes(remote)) return refused("PRB-REMOTE-UNKNOWN", `this repository has no remote named "${remote}"`, "use a name from git remote");
  const head = git(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const path = recordsPath(root);
  if (head === null || path === null) return refused("PRB-REPOSITORY-UNREADABLE", "HEAD or the Git directory could not be read", "repair the repository, then run this again");
  const held = remoteCommit(root, remote, destination, deps);
  if (held === null) return refused("PRB-REMOTE-UNREADABLE", `the remote gave no single answer for ${destination}; nothing was written`, "check that the push really happened and that the remote is reachable, then run this again");
  const existing = readRecords(path);
  if (existing.status === "damaged") return refused("PRB-RECORDS-DAMAGED", `line ${existing.line} of the readback record does not follow from the line before it; nothing was written`, DAMAGED_REPAIR);
  const ancestor = held !== head && spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", held, head], { shell: false, timeout: 15_000 }).status === 0;
  const status = held === head ? "confirmed" : ancestor ? "local-ahead" : "differs";
  const last = existing.records.at(-1);
  const same = last !== undefined && last.remote === remote && last.destination === destination && last.head === head && last.remoteCommit === held && last.status === status;
  const record = same ? last : { schema: PUBLICATION_READBACK_RECORD_SCHEMA, recordedAt: (deps.now ?? (() => new Date()))().toISOString(), remote, destination, head, remoteCommit: held, status, previousSha256: existing.lastDigest };
  if (!same) appendLine(path, JSON.stringify(record));
  const meaning = status === "confirmed" ? "The remote holds HEAD." : status === "local-ahead" ? "The remote holds an ancestor of HEAD; the local commits after it are not published." : "The remote holds a commit that is not HEAD and not one of its ancestors: check what was pushed.";
  return { exitCode: status === "differs" ? 1 : 0, result: { schema: RESULT_SCHEMA, status, record, unchanged: same, handoverLine: lineFor(record),
    message: `${meaning} Recorded privately outside the working tree, so no commit is needed. Take handoverLine into the next handover you write anyway; never make a commit only for it, least of all after the freeze.` } };
}

export function inspectPublicationReadback({ root }) {
  const path = recordsPath(root);
  if (path === null) return refused("PRB-REPOSITORY-UNREADABLE", "the Git directory could not be read", "repair the repository, then run this again");
  const existing = readRecords(path);
  if (existing.status === "damaged") return refused("PRB-RECORDS-DAMAGED", `line ${existing.line} of the readback record does not follow from the line before it`, DAMAGED_REPAIR);
  const latest = existing.records.at(-1) ?? null;
  return { exitCode: 0, result: { schema: RESULT_SCHEMA, status: latest === null ? "no-record" : "read", count: existing.records.length, latest, ...(latest === null ? {} : { handoverLine: lineFor(latest) }) } };
}
