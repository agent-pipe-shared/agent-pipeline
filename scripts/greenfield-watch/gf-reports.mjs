// SPDX-License-Identifier: SUL-1.0
// Tracked source of a greenfield watch tool (docs/operating-tools.md, section "Greenfield watch"). Never writes to a project.
// Purpose: wait until every named greenfield report file exists and has stopped growing, then print name, size and mtime (never content).
// usage:   node scripts/greenfield-watch/gf-reports.mjs [--once] [--max-minutes N] <report-file>...
//          The paths are given on the command line, so no project name or machine path is written into this repository.
//          --once checks a single time and exits 0 when all files are present, 3 when some are missing.
//          Without --once it polls every 60 s, and exits 0 once all files exist and are unchanged across two polls,
//          or 4 after --max-minutes (default 600).
import { statSync } from "node:fs";

let once = false;
let maxMinutes = 600;
const paths = [];
const args = process.argv.slice(2);
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === "--once") once = true;
  else if (args[index] === "--max-minutes") { maxMinutes = Number(args[index + 1]); index += 1; }
  else if (!paths.includes(args[index])) paths.push(args[index]);
}
if (paths.length === 0 || !Number.isFinite(maxMinutes) || maxMinutes <= 0) {
  console.error("usage: gf-reports.mjs [--once] [--max-minutes N] <report-file>...");
  process.exit(2);
}

function probe() {
  return paths.map(path => {
    try { const stat = statSync(path); return { path, present: true, size: stat.size, mtime: stat.mtime.toISOString() }; }
    catch { return { path, present: false }; }
  });
}
function print(rows) {
  for (const row of rows) console.log(row.present ? `present ${row.mtime} ${String(row.size).padStart(9)} ${row.path}` : `missing ${row.path}`);
}

if (once) {
  const rows = probe();
  print(rows);
  process.exit(rows.every(row => row.present) ? 0 : 3);
}

const deadline = Date.now() + maxMinutes * 60_000;
let previous = "";
for (;;) {
  const rows = probe();
  const key = JSON.stringify(rows);
  if (rows.every(row => row.present) && key === previous) {
    print(rows);
    process.exit(0);
  }
  previous = key;
  if (Date.now() > deadline) {
    print(rows);
    process.exit(4);
  }
  await new Promise(resolve => setTimeout(resolve, 60_000));
}
