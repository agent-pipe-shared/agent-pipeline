// SPDX-License-Identifier: SUL-1.0
/**
 * C68 D9 item 3 (F2; draft ADR "the Pipeline hardens the private folder of a Goldfish worktree it registered"): the ONE class of folder the
 * Pipeline may harden on Windows, as a test-pinned predicate, and the repair for it.
 *
 * The class is the `project` folder of a worktree for which ALL four conditions hold:
 *   recorded       the dispatch record names the worktree (a drive path that is not the primary checkout, a valid slice id, an operation id);
 *   listed         `git worktree list` run from the primary checkout lists it (drive paths compared after normalising forward and back
 *                  slashes, case-insensitively, trailing separators ignored);
 *   physical       it is a physical directory, no link or reparse point (lstat);
 *   armedOperation the caller's verifier confirms that the worktree's child is bound to ONE armed dispatch operation (C68 D15). This replaces the old
 *                  `evidence/dispatch-record-<sliceId>.json` condition: on the Antigravity route that file exists only once the host finalizes the run, so
 *                  at the child's first call it failed every time. The bound operation is a fact that exists at the first call. No verifier: not in class.
 * A worktree that fails any one is reported with the failed condition names and is NEVER repaired: the primary checkout, a user-made worktree and a
 * linked folder keep today's rule (report the cause, never repair). The repair hardens only `<worktree>\project`, requires that folder to be a
 * physical directory, never creates it, and reads the result back; a failed read-back stays `windows-authority-unavailable`.
 *
 * Every reader, the lister and both ACL functions are injectable: this module is pinned with Windows-shaped paths on Linux
 * (windows-worktree-hardening.test.mjs). It binds the record only from what the record names: never from a branch name or a HEAD.
 */
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { posix, win32 } from "node:path";

import { assessWindowsPrivateRoot, hardenWindowsPrivateDirectory } from "./windows-private-state.mjs";

const SLICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const OPERATION_ID = /^[a-f0-9]{32}$/u;
const DRIVE_PATH = /^[A-Za-z]:[\\/]/u;

/** One comparable spelling of a drive path: forward slashes, lower case, no trailing separator. */
function comparable(path) {
  return path.replaceAll("\\", "/").replace(/\/+$/u, "").toLowerCase();
}

/** Paths of `git worktree list --porcelain` (the primary checkout first); an unreadable text yields []. */
export function parseWorktreeList(porcelain) {
  if (typeof porcelain !== "string") return [];
  return porcelain.split(/\r?\n/u).filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length).trim()).filter((path) => path !== "");
}

function defaultListWorktrees(primaryRoot) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)));
  const run = spawnSync("git", ["-C", primaryRoot, "worktree", "list", "--porcelain"], { encoding: "utf8", shell: false, timeout: 15_000, maxBuffer: 1024 * 1024, env });
  return run.error || run.status !== 0 ? null : parseWorktreeList(run.stdout);
}

const probe = (lstat, path) => { try { return lstat(path); } catch { return null; } };
const isPhysicalDirectory = (stat) => stat !== null && stat.isDirectory() && !stat.isSymbolicLink();

/**
 * The four conditions for one dispatch record, judged and never acted on.
 * @returns {{ ok: boolean, failed: string[], conditions: { recorded: boolean, listed: boolean, physical: boolean, armedOperation: boolean } }}
 */
export function assessGoldfishWorktreeClass({ record, primaryRoot, listWorktrees = defaultListWorktrees, lstat = lstatSync, armedOperation } = {}) {
  const path = record?.worktreePath;
  const recorded = typeof path === "string" && DRIVE_PATH.test(path) && !/(?:^|[\\/])\.\.(?:[\\/]|$)/u.test(path)
    && typeof primaryRoot === "string" && primaryRoot !== "" && comparable(path) !== comparable(primaryRoot)
    && typeof record.sliceId === "string" && SLICE_ID.test(record.sliceId)
    && typeof record.operationId === "string" && OPERATION_ID.test(record.operationId);
  const conditions = { recorded, listed: false, physical: false, armedOperation: false };
  if (recorded) {
    let listed = null;
    try { listed = listWorktrees(primaryRoot); } catch { listed = null; }
    conditions.listed = Array.isArray(listed) && listed.some((entry) => typeof entry === "string" && comparable(entry) === comparable(path));
    conditions.physical = isPhysicalDirectory(probe(lstat, path));
    // Only a recorded, listed, physical worktree is worth the journal read; a verifier that throws or answers anything but `true` is "no".
    if (conditions.listed && conditions.physical && typeof armedOperation === "function") {
      try { conditions.armedOperation = armedOperation() === true; } catch { conditions.armedOperation = false; }
    }
  }
  const failed = Object.entries(conditions).filter(([, held]) => held !== true).map(([name]) => name);
  return { ok: failed.length === 0, failed, conditions };
}

/**
 * Harden the `project` folder of a registered Goldfish worktree, only when all four conditions hold, then read the result back.
 * Statuses: `hardened`; `not-in-class` (names the failed conditions; nothing touched); `not-applicable` (not Windows; nothing called);
 * `project-folder-absent` / `project-folder-linked` (nothing touched, nothing created); `windows-authority-unavailable` (the repair or its read-back
 * did not end secure; reported, never retried here).
 */
export function hardenGoldfishWorktree({ record, primaryRoot, platform = process.platform, listWorktrees, lstat = lstatSync, armedOperation, harden = hardenWindowsPrivateDirectory, assess = assessWindowsPrivateRoot } = {}) {
  if (platform !== "win32") return { status: "not-applicable", reason: "the repair exists for Windows ACLs only" };
  const verdict = assessGoldfishWorktreeClass({ record, primaryRoot, listWorktrees, lstat, armedOperation });
  if (!verdict.ok) return { status: "not-in-class", failed: verdict.failed, conditions: verdict.conditions, reason: `the worktree does not meet every condition (${verdict.failed.join(", ")}); it is reported, never repaired` };
  const target = (DRIVE_PATH.test(record.worktreePath) ? win32 : posix).join(record.worktreePath, "project");
  const folder = probe(lstat, target);
  if (folder !== null && folder.isSymbolicLink()) return { status: "project-folder-linked", target, reason: "the project folder is a link or reparse point; it is never hardened" };
  if (!isPhysicalDirectory(folder)) return { status: "project-folder-absent", target, reason: "the project folder is not a directory; it is never created here" };
  let repair;
  try { repair = harden(target); } catch (error) { return { status: "windows-authority-unavailable", target, reason: `hardening ${target} failed: ${error?.message ?? String(error)}` }; }
  let readBack;
  try { readBack = assess(target); } catch (error) { return { status: "windows-authority-unavailable", target, reason: `the read-back of ${target} failed: ${error?.message ?? String(error)}` }; }
  if (readBack?.status !== "secure") {
    return { status: "windows-authority-unavailable", target, repair: repair?.status ?? null, readBack: readBack ?? null, reason: `the read-back of ${target} is not secure (${readBack?.reason ?? readBack?.status ?? "no verdict"})` };
  }
  return { status: "hardened", target, repair: repair?.status ?? null, readBack };
}
