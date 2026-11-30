#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Purpose: print every filesystem-write API hit in the plugin-local import closure of one or more entry modules.
 * It is the analysis twin of GST33 in plugins/pipeline-core/hooks/guard-gate-strength.test.mjs (same forbidden list,
 * same comment filter, same plugin-local relative-import walk, same whole-source word test), so a decoupling slice can
 * measure a closure before the guard test is asked. It is a read-only analysis tool: never import it from production code.
 *
 * Usage:
 *   node scripts/import-closure-write-scan.mjs <pluginRoot> <entry> [<entry>...] [--skip <rel>[,<rel>...]]
 *     <pluginRoot>  plugin root directory (for example plugins/pipeline-core); entries are relative to it (lib/x.mjs)
 *     --skip        plugin-relative module paths the walk does not descend into (the SKIP environment variable, comma
 *                   separated, is read as well); every skipped import edge is printed as SKIPPED-IMPORT
 *
 * Output: one BAD block per file with a hit (the hit names and the import chain from an entry), then a summary line
 * `closure size <n> bad <n>`. Exit code: 0 no hit, 1 at least one hit, 2 usage error. Writes nothing.
 */
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const FORBIDDEN = ["writeFileSync", "appendFileSync", "mkdirSync", "rmSync", "renameSync", "unlinkSync", "openSync", "createWriteStream", "cpSync", "copyFileSync", "symlinkSync", "truncateSync", "chmodSync", "utimesSync"];
const PROMISE = FORBIDDEN.filter((name) => name !== "createWriteStream").map((name) => name.replace(/Sync$/u, ""));

function parseArgs(argv) {
  const positional = [];
  const skip = new Set((process.env.SKIP ?? "").split(",").filter(Boolean));
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--skip") { for (const item of String(argv[index += 1] ?? "").split(",").filter(Boolean)) skip.add(item); }
    else positional.push(argv[index]);
  }
  return { positional, skip };
}

function importSpecifiers(source) {
  const found = new Set();
  const code = source.split("\n").filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line)).join("\n");
  for (const re of [/\bfrom\s+["'](\.\.?\/[^"']+)["']/gu, /\bimport\(\s*["'](\.\.?\/[^"']+)["']\s*\)/gu]) {
    let match;
    while ((match = re.exec(code)) !== null) found.add(match[1]);
  }
  return [...found];
}

const { positional, skip } = parseArgs(process.argv.slice(2));
if (positional.length < 2) {
  console.error("usage: node scripts/import-closure-write-scan.mjs <pluginRoot> <entry> [<entry>...] [--skip <rel>[,<rel>...]]");
  process.exit(2);
}
const pluginRoot = resolve(positional[0]);
const visited = new Set();
const parent = new Map();

function walk(absolute, from) {
  if (visited.has(absolute)) return;
  visited.add(absolute);
  parent.set(absolute, from);
  for (const specifier of importSpecifiers(readFileSync(absolute, "utf8"))) {
    const target = resolve(dirname(absolute), specifier);
    const rel = relative(pluginRoot, target).replaceAll("\\", "/");
    if (rel === "" || rel.startsWith("..")) continue;
    if (skip.has(rel)) { console.log("SKIPPED-IMPORT", relative(pluginRoot, absolute).replaceAll("\\", "/"), "->", rel); continue; }
    walk(target, absolute);
  }
}

for (const entry of positional.slice(1)) walk(join(pluginRoot, entry), null);

let bad = 0;
for (const file of visited) {
  const source = readFileSync(file, "utf8");
  const hits = FORBIDDEN.filter((api) => new RegExp(`\\b${api}\\b`, "u").test(source));
  if (/from\s+["'](?:node:)?fs\/promises["']/u.test(source)) {
    for (const api of PROMISE) if (new RegExp(`\\b${api}\\s*\\(`, "u").test(source)) hits.push(`${api}()`);
  }
  if (hits.length === 0) continue;
  bad += 1;
  const chain = [];
  for (let at = file; at; at = parent.get(at)) chain.unshift(relative(pluginRoot, at).replaceAll("\\", "/"));
  console.log("BAD", relative(pluginRoot, file).replaceAll("\\", "/"), hits.join(","), "\n   via", chain.join(" > "));
}
console.log("closure size", visited.size, "bad", bad);
process.exit(bad > 0 ? 1 : 0);
