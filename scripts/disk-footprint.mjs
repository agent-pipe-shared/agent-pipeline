#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// Purpose: read-only disk-footprint report for the places Pipeline work fills (repository scratch/, build and Verify clones, worker
//          homes, agent worktrees, archive folders, the Windows drives seen from WSL). The PO's machines ran their drives nearly full
//          (2026-11-24); this measures where the bytes are before anything is removed. It never deletes, moves or writes anything.
// Usage:   node scripts/disk-footprint.mjs <dir>... [--top <n>] [--depth <n>] [--max-seconds <n>] [--find <name>]... [--skip <name>]...
//          --skip <name> leaves every entry with exactly that name out of the walk (e.g. OneDrive, whose cloud placeholders are slow
//          to list from WSL and occupy no local space when not downloaded).
//          For each <dir>: its total size and file count, then its <n> largest children (default 15), descending into the
//          largest child up to --depth levels (default 1). --find <name> lists directories with exactly that name (e.g. _archive,
//          .worktrees, worktrees) under the given roots together with their sizes. Symbolic links are never followed;
//          unreadable entries are counted as skipped. --max-seconds (default 600) bounds the whole walk; a cut-off total is marked "partial".
// Output:  plain text, one line per measured directory: size, file count, path.
// Tests:   node --test scripts/disk-footprint.test.mjs
import { lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Bytes a file occupies. Allocated blocks are used only when they are smaller than the apparent size (a sparse or compressed file);
 * otherwise the apparent size. Windows drives seen through WSL (drvfs) report nonsense block counts for cloud placeholders
 * (OneDrive "files on demand" showed exabytes), so a block count is never trusted above the apparent size.
 */
export function occupiedBytes(stat) {
  const blocks = typeof stat.blocks === "number" && stat.blocks > 0 ? stat.blocks * 512 : null;
  return blocks !== null && blocks < stat.size ? blocks : stat.size;
}

export function parseArgs(argv) {
  const out = { roots: [], top: 15, depth: 1, maxSeconds: 600, find: [], skip: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => { const v = argv[i + 1]; if (v === undefined) throw new Error(`${arg} needs a value`); i += 1; return v; };
    if (arg === "--top") out.top = Number(value());
    else if (arg === "--depth") out.depth = Number(value());
    else if (arg === "--max-seconds") out.maxSeconds = Number(value());
    else if (arg === "--find") out.find.push(value());
    else if (arg === "--skip") out.skip.push(value());
    else if (arg.startsWith("--")) throw new Error(`unknown flag ${arg}`);
    else out.roots.push(resolve(arg));
  }
  for (const [name, n] of [["--top", out.top], ["--depth", out.depth], ["--max-seconds", out.maxSeconds]]) {
    if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  }
  if (out.roots.length === 0) throw new Error("name at least one directory");
  return out;
}

/** Walks `dir` without following links; returns { bytes, files, skipped, partial, children: [{ path, bytes, files }] } (children only for the top level). */
export function measure(dir, { deadline = Infinity, wantChildren = false, onDir = null, skip = [] } = {}) {
  const result = { bytes: 0, files: 0, skipped: 0, partial: false, children: [] };
  const walk = (path, sink) => {
    if (Date.now() > deadline) { result.partial = true; return; }
    let entries;
    try { entries = readdirSync(path, { withFileTypes: true }); } catch { result.skipped += 1; return; }
    if (onDir !== null) onDir(path, entries);
    for (const entry of entries) {
      const child = join(path, entry.name);
      if (entry.isSymbolicLink() || skip.includes(entry.name)) continue;
      if (entry.isDirectory()) { walk(child, sink); continue; }
      try {
        const size = occupiedBytes(lstatSync(child));
        result.bytes += size; result.files += 1;
        if (sink) { sink.bytes += size; sink.files += 1; }
      } catch { result.skipped += 1; }
    }
  };
  if (!wantChildren) { walk(dir, null); return result; }
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { result.skipped += 1; return result; }
  if (onDir !== null) onDir(dir, entries);
  for (const entry of entries) {
    const child = join(dir, entry.name);
    if (entry.isSymbolicLink() || skip.includes(entry.name)) continue;
    if (entry.isDirectory()) {
      const sink = { path: child, bytes: 0, files: 0 };
      walk(child, sink);
      result.children.push(sink);
      continue;
    }
    try {
      // a single top-level file is listed beside the directories (a large image or dump would otherwise hide in the total)
      result.children.push({ path: child, bytes: occupiedBytes(lstatSync(child)), files: 1, file: true });
    } catch { result.skipped += 1; }
  }
  result.children.sort((a, b) => b.bytes - a.bytes);
  return result;
}

export const human = (bytes) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes; let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(unit === 0 ? 0 : 1).padStart(7)} ${units[unit].padEnd(2)}`;
};

function report(root, { top, depth, deadline, finds, skip, indent = "" }) {
  const found = [];
  const onDir = finds.length === 0 ? null : (path, entries) => {
    for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink() && finds.includes(entry.name)) found.push(join(path, entry.name));
  };
  const measured = measure(root, { deadline, wantChildren: true, onDir, skip });
  // every byte under the root belongs to exactly one child (a directory or a top-level file), so the children add up to the total
  const total = measured.children.reduce((sum, child) => sum + child.bytes, 0);
  const files = measured.children.reduce((sum, child) => sum + child.files, 0);
  const flags = [measured.partial ? "partial" : null, measured.skipped > 0 ? `${measured.skipped} unreadable` : null].filter(Boolean).join(", ");
  console.log(`${indent}${human(total)} ${String(files).padStart(9)} files  ${root}${flags === "" ? "" : `  (${flags})`}`);
  for (const child of measured.children.slice(0, top)) console.log(`${indent}  ${human(child.bytes)} ${String(child.files).padStart(9)} files  ${child.path}`);
  if (measured.children.length > top) console.log(`${indent}  ... ${measured.children.length - top} smaller entries`);
  const largestDirectory = measured.children.find((child) => child.file !== true);
  if (depth > 1 && largestDirectory !== undefined) report(largestDirectory.path, { top, depth: depth - 1, deadline, finds: [], skip, indent: `${indent}    ` });
  return found;
}

export function main(argv = process.argv.slice(2)) {
  let args;
  try { args = parseArgs(argv); } catch (error) { console.error(`disk-footprint: ${error.message}`); return 2; }
  const deadline = Date.now() + args.maxSeconds * 1000;
  const found = [];
  for (const root of args.roots) found.push(...report(root, { top: args.top, depth: args.depth, deadline, finds: args.find, skip: args.skip }));
  if (args.find.length > 0) {
    console.log(`found ${found.length} director${found.length === 1 ? "y" : "ies"} named ${args.find.join(", ")}:`);
    for (const path of found) {
      const measured = measure(path, { deadline });
      console.log(`  ${human(measured.bytes)} ${String(measured.files).padStart(9)} files  ${path}${measured.partial ? "  (partial)" : ""}`);
    }
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) process.exitCode = main();
