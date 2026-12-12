// SPDX-License-Identifier: SUL-1.0
/**
 * C70 O (intake G3, AC-264): the one check every route that records a verify command runs before it records it
 * (first configure-verify, set-phase --verify-command, and the ADR-0100 `configure-verify --replace` route).
 *
 * Node 24 treats a directory handed to `node --test` as a module to load and fails with "Cannot find module", so a verify command
 * of that form is red at Verify and costs a signature round to replace. The check sees:
 *   - `node --test <path>...`        several paths, flags before the paths skipped, every directory argument refused the same way
 *   - `npm test`, `npm run <name>`, `pnpm test|run <name>`, `yarn test|run <name>`
 *                                     resolved through the project's package.json `scripts` entry, one level deep, where that
 *                                     script is itself a `node --test ...` form
 * It decides only what it can decide: a pipeline, a redirect, a variable, an unknown tool or an unreadable package.json passes.
 * It runs no command and writes nothing; it reads the path types under `dir` and `dir/package.json`.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

const VERIFY_SELF_REFERENCE_RE = /verify-evidence-producer\.mjs|consumer-verify\.mjs|consumer-verify-check\.mjs/u;
const NODE_TEST_SINGLE_ARG_RE = /^node(?:\.exe)?\s+--test\s+(?:["']?)([^"'\s*]+)(?:["']?)\s*$/u;
const UNDECIDABLE_SHELL_RE = /[&|;<>$`()\\\r\n]/u;
const GLOB_RE = /[*?[\]{}]/u;
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn"]);
const SCRIPT_NAME_RE = /^[A-Za-z0-9:_.@-]+$/u;
const MAX_PACKAGE_JSON_BYTES = 1024 * 1024;
// Flags known to take no value. Every other flag written without `=` is assumed to take the NEXT word as its value (that word is then
// skipped, never read as a path), so a flag this list does not know can only make the check pass, never refuse a good command.
const BOOLEAN_FLAGS = new Set(["--test", "--test-only", "--watch", "--experimental-test-coverage", "--experimental-test-module-mocks",
  "--experimental-test-snapshots", "--test-update-snapshots", "--no-warnings", "--enable-source-maps", "--experimental-strip-types",
  "--no-experimental-strip-types", "--experimental-vm-modules", "--trace-warnings", "--expose-gc", "--force-exit"]);

/** Splits a simple command line into words (single and double quotes group); null when the line holds anything a word split cannot decide. */
function words(text) {
  if (typeof text !== "string" || UNDECIDABLE_SHELL_RE.test(text)) return null;
  const out = [];
  let current = null;
  let quote = null;
  for (const char of text.trim()) {
    if (quote !== null) { if (char === quote) quote = null; else current += char; continue; }
    if (char === '"' || char === "'") { quote = char; current ??= ""; continue; }
    if (/\s/u.test(char)) { if (current !== null) { out.push(current); current = null; } continue; }
    current = (current ?? "") + char;
  }
  if (quote !== null) return null;
  if (current !== null) out.push(current);
  return out;
}

function isDirectoryArgument(raw, dir) {
  if (raw === "" || GLOB_RE.test(raw)) return false;
  if (raw.endsWith("/") || raw.endsWith("\\")) return true;
  if (typeof dir !== "string" || dir === "") return false;
  try { return lstatSync(resolve(dir, raw)).isDirectory(); } catch (err) {
    return err?.code === "ENOENT" && !UNDECIDABLE_SHELL_RE.test(raw) && !/\.[^/\\]+$/u.test(raw);
  }
}

/** Analyzes a `node --test ...` word list: returns `{ kind: "directory", directory }`, `{ kind: "bare" }`, `{ kind: "ok" }`, or null when not a `node --test` command. */
function analyzeNodeTest(tokens, dir) {
  if (tokens === null || tokens.length < 2 || !/^node(?:\.exe)?$/u.test(tokens[0]) || tokens[1] !== "--test") return null;
  let onlyPaths = false;
  let pathCount = 0;
  for (let index = 2; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!onlyPaths && token === "--") { onlyPaths = true; continue; }
    // A flag written without `=` may take the next word as its value; only a flag known to be boolean leaves that word to be read as a path.
    if (!onlyPaths && token.startsWith("-")) { if (!token.includes("=") && !BOOLEAN_FLAGS.has(token)) index += 1; continue; }
    if (token !== "") pathCount += 1;
    if (isDirectoryArgument(token, dir)) return { kind: "directory", directory: token };
  }
  return pathCount === 0 ? { kind: "bare" } : { kind: "ok" };
}

// C75 V (R-10 rest): the proposal names the plain glob and the same glob with a per-test timeout (the spelling lib/dispatch-briefing-build.mjs proposes for a briefed check), so one hanging test fails fast with its own name.
const workingSpelling = (rawDirectory) => {
  const glob = `"${rawDirectory.replace(/[/\\]+$/u, "")}/**/*.test.mjs"`;
  return `\`node --test ${glob}\`; give the run a per-test timeout so one hanging test fails fast with its own name: \`node --test --test-timeout=120000 ${glob}\``;
};
const directoryRefusal = (command, rawDirectory) => `Error: --verify-command "${command}" passes a directory to \`node --test\`, which fails on Node 24 ("Cannot find module"). Use a glob or explicit test files instead, e.g. ${workingSpelling(rawDirectory)}.`;
const bareRefusal = (command) => `Error: --verify-command "${command}" runs bare \`node --test\` without an explicit path or glob, which sweeps \`scratch/\` tests into Verify. Use a glob or explicit test files instead, e.g. ${workingSpelling("tests")}.`;

/** The package.json script a `npm test` / `npm run <name>` style command runs, as `{ name, script }`, or null. */
function packageScriptOf(tokens, dir) {
  if (tokens === null || typeof dir !== "string" || dir === "" || !PACKAGE_MANAGERS.has(tokens[0])) return null;
  const name = tokens.length === 2 && tokens[1] === "test" ? "test" : tokens.length === 3 && tokens[1] === "run" ? tokens[2] : null;
  if (name === null || !SCRIPT_NAME_RE.test(name)) return null;
  try {
    const bytes = readFileSync(resolve(dir, "package.json"));
    if (bytes.length > MAX_PACKAGE_JSON_BYTES) return null;
    const scripts = JSON.parse(bytes.toString("utf8"))?.scripts;
    if (scripts === null || typeof scripts !== "object" || Array.isArray(scripts) || !Object.hasOwn(scripts, name) || typeof scripts[name] !== "string") return null;
    return { name, script: scripts[name] };
  } catch { return null; }
}

/**
 * A refusal text (`"Error: ..."`) when `command` cannot work as a verify command, or null. `dir` is the project root the command runs in.
 */
export function verifyCommandConfigurationProblem(command, dir) {
  if (typeof command !== "string") return null;
  if (VERIFY_SELF_REFERENCE_RE.test(command)) {
    return "Error: --verify-command must name the project's own test command, not verify-evidence-producer.mjs or consumer-verify-check.mjs.";
  }
  // The original single-path form first and unchanged (C48), so its spellings (a trailing backslash, a Windows path, `$DIR/`) keep their verdict.
  const singleArg = NODE_TEST_SINGLE_ARG_RE.exec(command.trim());
  if (singleArg) {
    const rawTarget = singleArg[1];
    const hasTrailingSlash = rawTarget.endsWith("/") || rawTarget.endsWith("\\");
    const isDirTarget = !hasTrailingSlash && !rawTarget.startsWith("-") && typeof dir === "string" && dir !== "" && !UNDECIDABLE_SHELL_RE.test(rawTarget) && isDirectoryArgument(rawTarget, dir);
    if (hasTrailingSlash || isDirTarget) return directoryRefusal(command, rawTarget);
  }
  const tokens = words(command);
  const direct = analyzeNodeTest(tokens, dir);
  if (direct?.kind === "directory") return directoryRefusal(command, direct.directory);
  if (direct?.kind === "bare") return bareRefusal(command);
  const packageScript = packageScriptOf(tokens, dir);
  if (packageScript !== null) {
    const scriptProblem = analyzeNodeTest(words(packageScript.script), dir);
    if (scriptProblem?.kind === "directory") {
      return `Error: --verify-command "${command}" runs the package.json script "${packageScript.name}" (\`${packageScript.script}\`), which passes a directory to \`node --test\` and fails on Node 24 ("Cannot find module"). Change that script to a glob or explicit test files, e.g. ${workingSpelling(scriptProblem.directory)}.`;
    }
    if (scriptProblem?.kind === "bare") {
      return `Error: --verify-command "${command}" runs the package.json script "${packageScript.name}" (\`${packageScript.script}\`), which runs bare \`node --test\` without an explicit path or glob and sweeps \`scratch/\` tests into Verify. Change that script to a glob or explicit test files, e.g. ${workingSpelling("tests")}.`;
    }
  }
  return null;
}

const UNCOVERED_SKIP_DIRS = new Set([
  ".git", "node_modules", "scratch", "audit-bundles", "specs",
  "evidence", "dist", "coverage", ".claude", ".codex", ".gemini",
]);
const TRACKED_TEST_FILE_RE = /\.test\.(?:mjs|cjs|js|ts)$/u;
const MAX_DISPLAY_UNCOVERED = 8;

function collectTestFiles(rootDir) {
  const results = [];
  const walk = (current) => {
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!UNCOVERED_SKIP_DIRS.has(entry.name)) walk(resolve(current, entry.name));
        continue;
      }
      if (entry.isFile() && TRACKED_TEST_FILE_RE.test(entry.name)) {
        const rel = relative(rootDir, resolve(current, entry.name)).replace(/\\/gu, "/");
        if (rel !== "" && !rel.startsWith("../")) results.push(rel);
      }
    }
  };
  walk(rootDir);
  return results.sort();
}

function compileGlobMatcher(rawToken) {
  const norm = rawToken.replace(/\\/gu, "/").replace(/^\.\//u, "").replace(/\/+$/u, "");
  if (norm === "") return () => false;
  if (!GLOB_RE.test(norm)) return (file) => file === norm || file.startsWith(`${norm}/`);
  let body = "";
  for (let i = 0; i < norm.length;) {
    if (norm.startsWith("**/", i)) { body += "(?:[^/]+/)*"; i += 3; continue; }
    if (norm.startsWith("**", i)) { body += ".*"; i += 2; continue; }
    const ch = norm[i];
    if (ch === "*") { body += "[^/]*"; i += 1; continue; }
    if (ch === "?") { body += "[^/]"; i += 1; continue; }
    if (ch === "{") {
      const end = norm.indexOf("}", i + 1);
      if (end > i + 1 && !norm.slice(i + 1, end).includes("{")) {
        const alts = norm.slice(i + 1, end).split(",").map((alt) => alt.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
        body += `(?:${alts.join("|")})`;
        i = end + 1;
        continue;
      }
    }
    body += ch.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    i += 1;
  }
  const re = new RegExp(`^${body}$`, "u");
  return (file) => re.test(file);
}

function nodeTestOperands(tokens) {
  if (tokens === null || tokens.length < 2 || !/^node(?:\.exe)?$/u.test(tokens[0]) || tokens[1] !== "--test") return null;
  const operands = [];
  let onlyPaths = false;
  for (let index = 2; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!onlyPaths && token === "--") { onlyPaths = true; continue; }
    if (!onlyPaths && token.startsWith("-")) { if (!token.includes("=") && !BOOLEAN_FLAGS.has(token)) index += 1; continue; }
    if (token !== "") operands.push(token);
  }
  return operands.length > 0 ? operands : null;
}

/**
 * Advisory check: warns when a `node --test <args>` verify command (or package.json script delegating to it)
 * leaves tracked `*.test.{mjs,cjs,js,ts}` files uncovered under `dir`. Returns `null` when covered or unanalyzable.
 */
export function uncoveredTestFilesWarning(command, dir) {
  if (typeof command !== "string" || typeof dir !== "string" || dir === "") return null;
  const tokens = words(command);
  let operands = nodeTestOperands(tokens);
  if (operands === null) {
    const pkg = packageScriptOf(tokens, dir);
    if (pkg !== null) operands = nodeTestOperands(words(pkg.script));
  }
  if (operands === null) return null;
  const rootDir = resolve(dir);
  const testFiles = collectTestFiles(rootDir);
  if (testFiles.length === 0) return null;
  const matchers = operands.map(compileGlobMatcher);
  const uncovered = testFiles.filter((file) => !matchers.some((match) => match(file)));
  if (uncovered.length === 0) return null;
  const shown = uncovered.slice(0, MAX_DISPLAY_UNCOVERED);
  const extra = uncovered.length > shown.length ? ` (+${uncovered.length - shown.length} more)` : "";
  return {
    uncovered,
    warning: `Warning: verify command (${command}) misses ${uncovered.length} tracked test file(s): ${shown.join(", ")}${extra}`,
  };
}
