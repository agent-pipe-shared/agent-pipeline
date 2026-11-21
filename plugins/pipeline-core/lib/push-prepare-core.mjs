// SPDX-License-Identifier: SUL-1.0
// Moved verbatim from scripts/push-prepare.mjs (candidate 33, slice C33-L3PR1); the script imports and re-exports remoteCommit and keeps its CLI.
import { spawnSync } from "node:child_process";

export const REMOTE_RE = /^[A-Za-z0-9._-]{1,80}$/u;
export const DESTINATION_RE = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
const REMOTE_OBJECT_ID_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/**
 * D161: the commit the remote holds at `destination`, or `null` for anything short of one
 * unambiguous answer. A bounded, read-only `git ls-remote`; it never fetches and never writes a
 * ref. A remote-tracking ref is deliberately NOT consulted: it only moves on a fetch, and a
 * repository whose fetch configuration is broken keeps a stale one forever.
 */
export function remoteCommit(dir, remote, destination, deps = {}) {
  if (!REMOTE_RE.test(remote ?? "") || String(remote).startsWith("-")) return null;
  if (!DESTINATION_RE.test(destination ?? "")) return null;
  const spawn = deps.lsRemoteSpawn ?? spawnSync;
  try {
    const result = spawn("git", ["-C", dir, "ls-remote", "--", remote, destination],
      { encoding: "utf8", shell: false, timeout: 15000, maxBuffer: 65536, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    if (result?.status !== 0 || typeof result.stdout !== "string") return null;
    const matches = result.stdout.split("\n").filter((line) => line !== "").map((line) => line.split("\t"))
      .filter((fields) => fields.length === 2 && fields[1] === destination);
    if (matches.length !== 1 || !REMOTE_OBJECT_ID_RE.test(matches[0][0])) return null;
    return matches[0][0];
  } catch { return null; }
}
