// SPDX-License-Identifier: SUL-1.0
// Purpose: remove the old build, rehearsal and work clones and working folders that pile up under this repository's `scratch/` (a
//          measured 236 GB checkout, about 130 GB in `scratch/clones` and 92 GB in `scratch/agent-out`; every candidate leaves its
//          clones behind and their results live on as held patches and commits, so a clone is only a cache). It is the repository-
//          side partner of `scripts/clean-test-leftovers.mjs` (the home folder) and is run the same way on every machine.
// Usage:   node scripts/clean-repo-scratch.mjs [plan|apply] [--keep-days <n>] [--root <repository root>]
//          `plan` (the default) prints what would go (name, size, files, age) and what stays and why, and removes nothing. `apply`
//          removes exactly the entries of that plan. --keep-days (default 1) keeps every entry modified within that many days, so
//          the candidate being built stays. The root defaults to the repository this script lives in.
// Scope:   only DIRECTORIES that are direct children of `scratch/clones`, `scratch/agent-out` and `scratch/agent-out/w24reh` are ever
//          considered; files (the helper scripts, notes, logs) and every other top-level entry of `scratch/` are never touched.
//          Kept whatever their age: the names in KEEP_NAMES (shared fixtures, the helper-script folder, the rehearsal folder itself).
//          A symbolic link is skipped, never followed. Each planned path must resolve inside `<root>/scratch/` or it is refused.
//          A planned directory that holds an object store a kept clone borrows (`.git/objects/info/alternates`, directly or by chain) is kept too; a `.git` file (linked worktree, separate git dir) is followed to its git dir and `commondir`, quoted alternates lines are decoded, and a planned directory whose `.git` file is unreadable or malformed is kept.
// Safety:  `apply` refuses while a Full Verify, a parallel run or a Verify run is active on this machine (checked through `/proc` on
//          Linux; on a machine without `/proc` it says so and relies on the person). The home folder, `.fv`, `fvc` and the PO's
//          project folders are outside this script's scope. A `git clone --shared` clone that is kept never loses the clone it borrows from, so it keeps working (plan and the unattended Full Verify sweep alike). No path is written into this file; the root comes from its own location.
// Data:    writes nothing but the removals of `apply`; reads sizes by walking each planned entry once.
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { removeTestTree } from "../plugins/pipeline-core/lib/test-home-cleanup.mjs";

/** Parent folders (relative to `scratch/`) whose direct child directories are candidates. */
export const SCAN_PARENTS = Object.freeze(["clones", "agent-out", "agent-out/w24reh"]);
/** Child names kept whatever their age: fixtures, the helper-script folder and the rehearsal folder (its children are scanned). */
export const KEEP_NAMES = Object.freeze(["fixtures", "scratch", "c29", "w24reh"]);
/** Command-line fragments that mean a test or Verify run is active (no removal while one is). */
export const ACTIVE_RUN_MARKERS = Object.freeze(["full-verify.mjs", "run-parallel.mjs", "harness/scripts/verify.mjs", "run-quiet.mjs", "run-list.mjs"]);

function measure(path) {
  let bytes = 0, files = 0;
  const stack = [path];
  while (stack.length) {
    const current = stack.pop();
    let stat;
    try { stat = lstatSync(current); } catch { continue; }
    if (stat.isDirectory() && !stat.isSymbolicLink()) { try { for (const entry of readdirSync(current)) stack.push(join(current, entry)); } catch { /* unreadable */ } }
    else { bytes += stat.size; files += 1; }
  }
  return { bytes, files };
}

/** True when `path` really lies inside `<root>/scratch/` (real paths, so a link cannot lead out). */
export function isInsideScratch(root, path) {
  try {
    const scratch = realpathSync(join(root, "scratch"));
    const real = realpathSync(path);
    return real !== scratch && real.startsWith(scratch + sep);
  } catch { return false; }
}

export function planScratch({ root, keepDays = 1, now = Date.now(), excludePaths = [] } = {}) {
  const scratch = join(root, "scratch");
  const excluded = new Set();
  for (const raw of Array.isArray(excludePaths) ? excludePaths : []) {
    if (typeof raw !== "string" || raw === "") continue;
    try { excluded.add(realpathSync(raw)); } catch { excluded.add(resolve(raw)); }
  }
  const planned = [], kept = [], keptDirs = [];
  for (const parent of SCAN_PARENTS) {
    let names;
    try { names = readdirSync(join(scratch, parent)); } catch { continue; }
    for (const name of names) {
      const label = `${parent}/${name}`;
      const path = join(scratch, parent, name);
      let stat;
      try { stat = lstatSync(path); } catch { continue; }
      if (stat.isSymbolicLink()) { kept.push({ name: label, reason: "symbolic link" }); continue; }
      if (!stat.isDirectory()) continue;
      const keep = (reason) => { kept.push({ name: label, reason }); keptDirs.push({ name: label, path }); };
      if (KEEP_NAMES.includes(name)) { keep("kept by name"); continue; }
      let realPath = resolve(path);
      try { realPath = realpathSync(path); } catch { /* handled by isInsideScratch below */ }
      if (excluded.has(realPath)) { keep("excluded (active)"); continue; }
      const ageDays = (now - stat.mtimeMs) / 86400000;
      if (ageDays < keepDays) { keep(`younger than ${keepDays} d`); continue; }
      if (!isInsideScratch(root, path)) { keep("outside scratch (refused)"); continue; }
      planned.push({ name: label, path, ageDays, ...measure(path) });
    }
  }
  keepBorrowedObjectStores(planned, kept, keptDirs);
  return { planned, kept };
}

const C_ESCAPES = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92, '"': 34 };

/** One alternates line as git reads it: a plain path, or a C-style quoted one (`"..."` with `\n`-style and `\ooo` octal escapes); null when the quoted form is malformed. */
export function decodeAlternatesLine(line) {
  if (!line.startsWith('"')) return line;
  if (line.length < 2 || !line.endsWith('"')) return null;
  const bytes = [], source = Buffer.from(line.slice(1, -1), "utf8");
  for (let index = 0; index < source.length; index += 1) {
    const byte = source[index];
    if (byte === 34) return null;
    if (byte !== 92) { bytes.push(byte); continue; }
    const next = String.fromCharCode(source[index + 1] ?? 0);
    if (next in C_ESCAPES) { bytes.push(C_ESCAPES[next]); index += 1; continue; }
    const octal = source.subarray(index + 1, index + 4).toString("latin1");
    if (!/^[0-3][0-7][0-7]$/u.test(octal)) return null;
    bytes.push(parseInt(octal, 8));
    index += 3;
  }
  return Buffer.from(bytes).toString("utf8");
}

/**
 * Where a directory's git data lives: `.git` as a directory is its own git dir; `.git` as a file (`gitdir: <path>`, relative to that directory) names the git dir of a
 * linked worktree or a separate git dir, whose `commondir` (when present) holds the shared objects. { gitDir, commonDir } or { malformed: true }; null when there is no `.git`.
 */
function gitDirsOf(dir) {
  const dotGit = join(dir, ".git");
  let stat;
  try { stat = lstatSync(dotGit); } catch { return null; }
  if (stat.isDirectory()) return { gitDir: dotGit, commonDir: dotGit, indirect: false };
  if (!stat.isFile()) return { malformed: true };
  try {
    const match = /^gitdir:[ \t]*(.+?)[ \t]*$/mu.exec(readFileSync(dotGit, "utf8"));
    if (match === null) return { malformed: true };
    const gitDir = resolve(dir, match[1]);
    let commonDir = gitDir;
    try { commonDir = resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim()); } catch { /* no commondir: the git dir itself holds the objects */ }
    return { gitDir, commonDir, indirect: true };
  } catch { return { malformed: true }; }
}

/** The object directories a directory's git data borrows or lives in: its common dir (when `.git` is a file) and the alternates of that common dir (absolute, or relative to its `objects` directory, plain or quoted); [] when unreadable. */
function alternatesOf(dir) {
  const dirs = gitDirsOf(dir);
  if (dirs === null || dirs.malformed) return [];
  const objects = join(dirs.commonDir, "objects");
  const own = dirs.indirect ? [dirs.commonDir] : [];
  let text;
  try { text = readFileSync(join(objects, "info", "alternates"), "utf8"); } catch { return own; }
  const listed = text.split(/\r?\n/u).map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#")).map(decodeAlternatesLine).filter((line) => line !== null && line !== "");
  return [...own, ...listed.map((line) => resolve(objects, line))];
}

/** Moves every planned entry whose directory holds an object store a kept entry borrows (directly or by chain) from `planned` to `kept`. */
function keepBorrowedObjectStores(planned, kept, keptDirs) {
  const real = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };
  for (let index = planned.length - 1; index >= 0; index -= 1) {
    const dirs = gitDirsOf(planned[index].path);
    if (dirs === null || !dirs.malformed) continue;
    const [item] = planned.splice(index, 1);
    kept.push({ name: item.name, reason: "unreadable or malformed .git file" });
  }
  for (let index = 0; index < keptDirs.length; index += 1) {
    const borrower = keptDirs[index];
    for (const store of alternatesOf(borrower.path).map(real)) {
      const hit = planned.findIndex((item) => { const base = real(item.path); return store === base || store.startsWith(base + sep); });
      if (hit === -1) continue;
      const [item] = planned.splice(hit, 1);
      kept.push({ name: item.name, reason: `object store borrowed by ${borrower.name}` });
      keptDirs.push({ name: item.name, path: item.path });
    }
  }
}

/** Command lines of the processes running now (Linux `/proc`), or null when they cannot be read. */
export function readActiveCommandLines(proc = "/proc") {
  try {
    const lines = [];
    for (const entry of readdirSync(proc)) {
      if (!/^\d+$/u.test(entry) || Number(entry) === process.pid) continue;
      try { lines.push(readFileSync(join(proc, entry, "cmdline"), "utf8").split("\0").join(" ")); } catch { /* process ended */ }
    }
    return lines;
  } catch { return null; }
}

/** The markers found in any of the given command lines (pure). */
export function activeRunsIn(commandLines, markers = ACTIVE_RUN_MARKERS) {
  return markers.filter((marker) => commandLines.some((line) => line.includes(marker)));
}

export function applyPlan(planned) {
  let removed = 0;
  for (const item of planned) if (removeTestTree(item.path)) removed += 1; else console.error(`failed ${item.name}`);
  return removed;
}

/**
 * C62: plan and (with `apply`) remove stale `scratch/clones/` and `scratch/agent-out/` trees in one call.
 * Used at the end of Full Verify so throwaway clones and rehearsal dirs older than `keepDays` (default 1 = 24 h)
 * never accumulate. Never throws; `excludePaths` keeps the active clone untouched.
 */
export function sweepRepoScratch({ root, keepDays = 1, now = Date.now(), apply = true, excludePaths = [] } = {}) {
  try {
    const { planned } = planScratch({ root, keepDays, now, excludePaths });
    const bytes = planned.reduce((sum, item) => sum + item.bytes, 0);
    if (!apply) return { planned: planned.length, removed: 0, bytes };
    let removed = 0;
    for (const item of planned) if (removeTestTree(item.path)) removed += 1;
    return { planned: planned.length, removed, bytes };
  } catch { return { planned: 0, removed: 0, bytes: 0 }; }
}

function main(argv) {
  const mode = argv.find((arg) => arg === "plan" || arg === "apply") ?? "plan";
  const valueOf = (flag) => { const index = argv.indexOf(flag); return index === -1 ? undefined : argv[index + 1]; };
  const keepDays = valueOf("--keep-days") === undefined ? 1 : Number(valueOf("--keep-days"));
  if (!Number.isFinite(keepDays) || keepDays < 0) { console.error("clean-repo-scratch: REFUSED: --keep-days needs a non-negative number"); return 2; }
  const root = resolve(valueOf("--root") ?? fileURLToPath(new URL("..", import.meta.url)));
  const { planned, kept } = planScratch({ root, keepDays });
  for (const item of planned) console.log(`${(item.bytes / 1048576).toFixed(1).padStart(10)} MB ${String(item.files).padStart(8)} files ${item.ageDays.toFixed(1).padStart(6)} d  ${item.name}`);
  for (const item of kept) console.log(`   kept  ${item.name} (${item.reason})`);
  const total = planned.reduce((sum, item) => sum + item.bytes, 0);
  console.log(`${mode === "apply" ? "removing" : "plan"}: ${planned.length} entries, ${(total / 1073741824).toFixed(2)} GB; ${kept.length} kept`);
  if (mode !== "apply") { console.log("nothing removed; run `apply` to remove exactly these entries"); return 0; }
  const lines = readActiveCommandLines();
  if (lines === null) console.log("note: no /proc here, so an active Verify or test run cannot be detected; make sure none is running");
  else {
    const active = activeRunsIn(lines);
    if (active.length > 0) { console.error(`clean-repo-scratch: REFUSED: a run is active (${active.join(", ")}); wait until it ends, then run apply again`); return 2; }
  }
  const removed = applyPlan(planned);
  console.log(`removed ${removed} of ${planned.length}`);
  return removed === planned.length ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exit(main(process.argv.slice(2)));
