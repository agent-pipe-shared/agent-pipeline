#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Windows measurement for the verdict receipt (ADR-0127 Decision 3, design 5.3): does the `ctimeNs` that Node reads through
 * `fs.lstatSync(path, { bigint: true })` move when an object's ACL or owner changes, and when an inherited ACE propagates to it?
 * The DACL receipt (`DACL_RECEIPT_ENABLED` in plugins/pipeline-core/lib/windows-private-state.mjs) stays OFF until every row
 * for BOTH a file and a directory prints `MOVED`. This script writes nothing outside one temporary directory it removes at the end.
 *
 * Usage (native Windows, a normal user shell; the owner row may need an elevated shell and is then reported `NOT-RUN`):
 *   node scripts/receipt-ctime-bench.mjs [--keep]
 * Output: one line per operation and object (ctimeNs before and after), then a summary; paste it into the follow-up that flips the constant.
 * Exit code: 0 every row MOVED; 1 a row UNCHANGED or NOT-RUN (keep the receipt off); 2 not native Windows (nothing measured).
 */
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSyncClosed } from "../plugins/pipeline-core/lib/sync-process.mjs";

if (process.platform !== "win32") {
  console.log("receipt-ctime-bench: not native Windows; nothing was measured (exit 2)");
  process.exit(2);
}

const keep = process.argv.includes("--keep");
const EVERYONE = "*S-1-1-0";
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const ctime = (path) => String(lstatSync(path, { bigint: true }).ctimeNs);
const icacls = (args) => spawnSyncClosed("icacls", args, { encoding: "utf8", windowsHide: true });

const base = mkdtempSync(join(tmpdir(), "receipt-ctime-bench-"));
const rows = [];

function measure(operation, label, path, change) {
  const before = ctime(path);
  pause(100);
  const done = change();
  const after = ctime(path);
  const verdict = done === false ? "NOT-RUN" : before !== after ? "MOVED" : "UNCHANGED";
  rows.push({ operation, label, verdict });
  console.log(`${operation.padEnd(34)} ${label.padEnd(5)} before=${before} after=${after} ${verdict}`);
}

try {
  const directory = join(base, "dir");
  const file = join(base, "file.txt");
  mkdirSync(directory);
  writeFileSync(file, "x");
  for (const [label, path] of [["file", file], ["dir", directory]]) {
    measure("ACL grant (Everyone, read)", label, path, () => icacls([path, "/grant", `${EVERYONE}:(R)`]).status === 0);
    measure("ACL removal (Everyone)", label, path, () => icacls([path, "/remove", EVERYONE]).status === 0);
    measure("owner change (Administrators)", label, path, () => icacls([path, "/setowner", "*S-1-5-32-544"]).status === 0);
  }
  // Inherited-ACE propagation: an inheritable grant on the parent reaches children that inherit. The children are observed, not touched.
  const parent = join(base, "parent");
  const childFile = join(parent, "child.txt");
  const childDirectory = join(parent, "child-dir");
  mkdirSync(parent);
  writeFileSync(childFile, "x");
  mkdirSync(childDirectory);
  for (const [label, path] of [["file", childFile], ["dir", childDirectory]]) {
    measure("inherited ACE added at the parent", label, path, () => icacls([parent, "/grant", `${EVERYONE}:(OI)(CI)(R)`]).status === 0);
    measure("inherited ACE removed at the parent", label, path, () => icacls([parent, "/remove", EVERYONE]).status === 0);
  }
} finally {
  if (!keep) rmSync(base, { recursive: true, force: true });
}

const measured = rows.filter((row) => row.verdict !== "NOT-RUN");
const unchanged = measured.filter((row) => row.verdict === "UNCHANGED");
const notRun = rows.filter((row) => row.verdict === "NOT-RUN");
console.log(`summary: ${measured.length} measured, ${unchanged.length} UNCHANGED, ${notRun.length} NOT-RUN`);
console.log(unchanged.length === 0 && notRun.length === 0
  ? "result: every measured row MOVED; the DACL receipt may be enabled for these cases"
  : "result: keep DACL_RECEIPT_ENABLED false until every row (file and directory) prints MOVED");
process.exit(unchanged.length === 0 && notRun.length === 0 ? 0 : 1);
