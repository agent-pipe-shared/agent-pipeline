// SPDX-License-Identifier: SUL-1.0
// Purpose: stamp the three runner manifests of plugins/pipeline-core with a candidate version.
// Usage:   node scripts/stamp-candidate.mjs [--dry-run]     (run from the repository root)
// Inputs:  the clean, committed checkout (HEAD identity) and the three manifests
//          plugins/pipeline-core/.codex-plugin/plugin.json, .claude-plugin/plugin.json and plugin.json.
// Output:  JSON plan or result on stdout. Version format: <BASE_VERSION>+<runner>.<UTC yyyymmddhhmmss>.<7-char HEAD>.
// Data:    none besides the manifests. NOT read-only unless --dry-run: it rewrites the three manifests.
// Notes:   refuses any dirty or staged checkout; validates every manifest before the first write;
//          never installs (installation is the operator's marketplace procedure). The stamp commit
//          carries a Checkpoint-Intent trailer.
// Stamps source manifests only. Installation remains the operator's established
// GitHub-marketplace procedure. A stamp is a post-freeze operation: it refuses
// any dirty or staged checkout, derives its suffix from the frozen HEAD, and
// writes all runner manifests in one consistent format.
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// The semantic base every manifest must currently carry; change it when the candidate line moves on.
const BASE_VERSION = "0.7.0";
const USAGE = "usage: node scripts/stamp-candidate.mjs [--dry-run]";

const PLUGIN_PATH = "plugins/pipeline-core";
const WIN32_ARGV_SCAN_DIRS = Object.freeze([
  `${PLUGIN_PATH}/scripts`,
  `${PLUGIN_PATH}/lib`,
  `${PLUGIN_PATH}/hooks`,
]);
const WIN32_ARGV_ENDSWITH_RE = /\bargv\[\d+\]\.endsWith\(\s*["']\//u;

const MANIFESTS = Object.freeze({
  codex: { path: `${PLUGIN_PATH}/.codex-plugin/plugin.json`, name: "pipeline-core" },
  claude: { path: `${PLUGIN_PATH}/.claude-plugin/plugin.json`, name: "pipeline-core" },
  antigravity: { path: `${PLUGIN_PATH}/plugin.json`, name: "agent-pipeline-core" },
});

export const PRE_STAMP_GATES = Object.freeze([
  Object.freeze({ name: "kernel-closure", kind: "command", args: ["plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs"] }),
  Object.freeze({ name: "architecture-boundary", kind: "command", args: ["plugins/pipeline-core/scripts/architecture-boundary-check.mjs", "--root", "."] }),
  Object.freeze({ name: "sync-spawn-stdin", kind: "command", args: ["harness/scripts/check-sync-spawn-stdin.mjs"] }),
  Object.freeze({ name: "private-identifiers", kind: "command", args: ["plugins/pipeline-core/scripts/check-private-identifiers.mjs"] }),
  Object.freeze({ name: "reader-inputs", kind: "command", args: ["scripts/sync-reader-inputs.mjs", ".", "--check"] }),
  Object.freeze({ name: "win32-argv-path-lint", kind: "lint" }),
]);

function stripCommentsPreserveLines(text) {
  const out = text.split("");
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") {
      let end = text.indexOf("\n", i);
      if (end < 0) end = text.length;
      blank(i, end);
      i = end;
    } else if (c === "/" && text[i + 1] === "*") {
      let end = text.indexOf("*/", i + 2);
      end = end < 0 ? text.length : end + 2;
      blank(i, end);
      i = end;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && (c === "`" || text[j] !== "\n")) {
        j += text[j] === "\\" ? 2 : 1;
      }
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join("");
}

function collectMjsFiles(rootDir, relDir, out) {
  let entries;
  try {
    entries = readdirSync(join(rootDir, relDir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const relPath = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      collectMjsFiles(rootDir, relPath, out);
    } else if (entry.isFile() && entry.name.endsWith(".mjs") && !entry.name.endsWith(".test.mjs")) {
      out.push(relPath);
    }
  }
}

export function lintWin32ArgvPaths(rootDir = process.cwd()) {
  const absRoot = resolve(rootDir);
  const files = [];
  for (const relDir of WIN32_ARGV_SCAN_DIRS) collectMjsFiles(absRoot, relDir, files);
  files.sort();
  const findings = [];
  for (const relPath of files) {
    const text = readFileSync(join(absRoot, relPath), "utf8");
    const clean = stripCommentsPreserveLines(text);
    const rawLines = text.split(/\r?\n/u);
    const cleanLines = clean.split(/\r?\n/u);
    for (let idx = 0; idx < cleanLines.length; idx++) {
      if (WIN32_ARGV_ENDSWITH_RE.test(cleanLines[idx])) {
        findings.push({ file: relPath, line: idx + 1, text: rawLines[idx].trim() });
      }
    }
  }
  return findings;
}

export function runPreStampGates(rootDir = process.cwd(), { execPath = process.execPath } = {}) {
  const absRoot = resolve(rootDir);
  const passed = [];
  const failures = [];
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const gate of PRE_STAMP_GATES) {
    if (gate.kind === "lint") {
      const findings = lintWin32ArgvPaths(absRoot);
      if (findings.length > 0) {
        failures.push({
          name: gate.name,
          detail: findings.map((f) => `${f.file}:${f.line}: ${f.text}`).join("\n"),
        });
      } else {
        passed.push(gate.name);
      }
      continue;
    }
    const result = spawnSync(execPath, gate.args, {
      cwd: absRoot,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.error || result.status !== 0) {
      const detail = result.error
        ? result.error.message
        : `${result.stderr ?? ""}${result.stdout ?? ""}`.trim() || `exit ${result.status}`;
      failures.push({ name: gate.name, detail });
    } else {
      passed.push(gate.name);
    }
  }
  if (failures.length > 0) {
    const summary = failures.map((f) => f.name).join(", ");
    const details = failures.map((f) => `[${f.name}] ${f.detail}`).join("\n");
    throw new Error(`pre-stamp gate(s) failed (${summary}):\n${details}`);
  }
  return { ok: true, passed };
}

function git(args, rootDir) {
  const result = spawnSync("git", args, {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0) {
    const msg = result.error ? result.error.message : (result.stderr || result.stdout || "").trim();
    throw new Error(`git ${args.join(" ")} failed: ${msg}`);
  }
  return result.stdout.trim();
}

function readManifest({ path, name }, runner, rootDir) {
  const value = JSON.parse(readFileSync(join(rootDir, path), "utf8"));
  if (value.name !== name) throw new Error(`unexpected ${runner} manifest name`);
  const base = /^([0-9]+\.[0-9]+\.[0-9]+)(?:\+.*)?$/u.exec(value.version ?? "")?.[1];
  if (base !== BASE_VERSION) throw new Error(`unexpected ${runner} base version`);
  return { value, base };
}

export function main(argv = process.argv.slice(2), { root = process.cwd(), execPath = process.execPath } = {}) {
  const dryRun = argv.includes("--dry-run");
  const unknown = argv.filter(arg => arg !== "--dry-run");
  if (unknown.length > 0) throw new Error(USAGE);

  const status = git(["status", "--porcelain"], root);
  if (status !== "") throw new Error("refusing to stamp a non-frozen checkout: commit or stash every tracked change first");
  const shortCommit = git(["rev-parse", "--short=7", "HEAD"], root);
  if (!/^[a-f0-9]{7}$/u.test(shortCommit)) throw new Error("cannot derive a seven-character lowercase HEAD identity");
  const timestamp = new Date().toISOString().replace(/[-:TZ.]/gu, "").slice(0, 14);
  const candidateIdentity = `${timestamp}.${shortCommit}`;

  // Validate every manifest before the first write. A malformed later runner
  // must never leave Codex or Claude stamped to a different candidate.
  const prepared = Object.entries(MANIFESTS).map(([runner, definition]) => {
    const { value, base } = readManifest(definition, runner, root);
    value.version = `${base}+${runner}.${candidateIdentity}`;
    return { runner, definition, value };
  });

  const preStampGates = runPreStampGates(root, { execPath });

  const stamped = {};
  for (const { runner, definition, value } of prepared) {
    stamped[runner] = { name: value.name, version: value.version, path: definition.path };
    if (!dryRun) {
      const target = join(root, definition.path);
      const temporary = `${target}.stamp-${process.pid}`;
      writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
      renameSync(temporary, target);
    }
  }

  console.log(JSON.stringify({
    status: dryRun ? "stamp-plan-all-runners" : "stamped-all-runners",
    timestamp,
    commit: shortCommit,
    candidateIdentity,
    preStampGates,
    manifests: stamped,
    installation: "not-performed",
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
