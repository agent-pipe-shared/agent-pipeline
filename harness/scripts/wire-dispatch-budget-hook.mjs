#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Operator tool: wire `guard-dispatch-budget.mjs` into the PreToolUse dispatcher table.
 *
 * C71 S3 (ADR-0127 Decision 2). hooks.json used to carry one PreToolUse entry per guard and this tool inserted that entry as an anchored text
 * block. hooks.json now registers one dispatcher process per tool FAMILY, and which guards run for which tool is a row of
 * `plugins/pipeline-core/hooks/pretool-guard-table.mjs` (TOOLS: tool name -> guard ids in run order). Wiring the guard therefore means adding the
 * guard id `dispatch-budget` to the TOOLS list of every tool the budget counts -- idempotently, so a second run changes nothing. The guard's own
 * why-text (the match-all matcher that matched nothing, the enumerated tool list, SendMessage) lives beside its GUARDS row in that file.
 *
 * WHAT IT CHECKS BEFORE IT WRITES (every check is fail-closed):
 *   1. The table exists and parses; it is unmodified in git (no hand edit is clobbered).
 *   2. The guard script exists; its own suite passes right now and is registered in Verify as `guard-dispatch-budget-tests`.
 *   3. Every tool to wire is named by some dispatcher family matcher of hooks.json: a table row for a tool no matcher routes is the NotebookEdit
 *      failure again (a guard that is correct and never reached).
 *   4. A guard list shared with a tool that is NOT to be wired is never patched (it would wire that tool silently).
 * AFTER WRITING it re-imports the table and checks every tool's list: the guard is present exactly once where it was asked for and no other
 * list changed; on any failure the original bytes are restored. It does NOT commit, and it touches neither hooks.json nor the capability
 * inventory: the hook surfaces of the dispatcher families are unchanged by a table row.
 *
 * USAGE
 *   node harness/scripts/wire-dispatch-budget-hook.mjs --check   # dry run, writes nothing
 *   node harness/scripts/wire-dispatch-budget-hook.mjs           # apply
 *
 * Exit 0 = wired and verified, or already wired. Any other exit code means nothing was left changed.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const TABLE_RELATIVE_PATH = "plugins/pipeline-core/hooks/pretool-guard-table.mjs";
export const HOOKS_RELATIVE_PATH = "plugins/pipeline-core/hooks/hooks.json";
export const GUARD_ID = "dispatch-budget";
// C28 (AC-108): SendMessage is in the list -- a Critic resume is the orchestrator's SendMessage, and the guard admits only its generated text.
export const TOOLS_TO_WIRE = ["Bash", "Edit", "Glob", "Grep", "NotebookEdit", "Read", "SendMessage", "Task", "TodoWrite", "WebFetch", "WebSearch", "Write"];
// The re-pointed surface id: the table row, not hooks.json (the inventory discovers hook surfaces from the manifests only, see the notes).
export const SURFACE_ID = `table:${TABLE_RELATIVE_PATH}:TOOLS:${GUARD_ID}`;
const GUARD_RELATIVE_PATH = "plugins/pipeline-core/hooks/guard-dispatch-budget.mjs";
const GUARD_SUITE_RELATIVE_PATH = "plugins/pipeline-core/hooks/guard-dispatch-budget.test.mjs";
const VERIFY_SUITE_NAME = "guard-dispatch-budget-tests";

const TOOLS_BLOCK = /export const TOOLS = Object\.freeze\(\{\n([\s\S]*?)\n\}\);/u;

/** The `[ ... ]` literal that backs TOOLS[tool]: inline, or the const it names. Returns { start, end } offsets of the bracketed literal. */
function listLiteral(source, tool) {
  const block = TOOLS_BLOCK.exec(source);
  if (block === null) throw new Error("the TOOLS block of the table was not found");
  const blockStart = block.index + block[0].indexOf(block[1]);
  const entry = new RegExp(`(?<![A-Za-z0-9_])${tool}:\\s*(\\[[^\\]]*\\]|[A-Z][A-Z0-9_]*)`, "u").exec(block[1]);
  if (entry === null) throw new Error(`no TOOLS entry for ${tool} in the table`);
  if (entry[1].startsWith("[")) {
    const start = blockStart + entry.index + entry[0].indexOf("[");
    return { start, end: start + entry[1].length };
  }
  const declaration = new RegExp(`const ${entry[1]} = (\\[[^\\]]*\\]);`, "u").exec(source);
  if (declaration === null) throw new Error(`the list ${entry[1]} behind TOOLS.${tool} was not found`);
  const start = declaration.index + declaration[0].indexOf("[");
  return { start, end: start + declaration[1].length };
}

/**
 * Add `guardId` to the TOOLS list of each of `tools` (`position`: "front" or "back"), idempotently. Returns { text, changed }: the new source and
 * the tools whose list gained the id. A list that also serves a tool outside `tools` is never patched.
 */
export function addGuardToTools(source, guardId, tools, { position = "back" } = {}) {
  const literals = new Map();
  for (const tool of tools) {
    const literal = listLiteral(source, tool);
    literals.set(literal.start, { ...literal, tools: [...(literals.get(literal.start)?.tools ?? []), tool] });
  }
  const changed = [];
  let text = source;
  for (const literal of [...literals.values()].sort((left, right) => right.start - left.start)) {
    const body = source.slice(literal.start + 1, literal.end - 1);
    const members = [...body.matchAll(/"([^"]+)"/gu)].map((match) => match[1]);
    if (members.includes(guardId)) continue;
    const blockTools = [...TOOLS_BLOCK.exec(source)[1].matchAll(/(?<![A-Za-z0-9_])([A-Za-z]+):\s*(?:\[|[A-Z][A-Z0-9_]*)/gu)].map((match) => match[1]);
    const shared = blockTools.filter((tool) => listLiteral(source, tool).start === literal.start && !tools.includes(tool));
    if (shared.length > 0) throw new Error(`the list behind ${literal.tools.join(", ")} also serves ${shared.join(", ")}, which is not to be wired; refusing to patch a shared list. Nothing was written.`);
    const inserted = position === "front" ? `["${guardId}"${members.length > 0 ? ", " : ""}${body.trimStart()}]` : `[${body.trimEnd()}${members.length > 0 ? ", " : ""}"${guardId}"]`;
    text = text.slice(0, literal.start) + inserted + text.slice(literal.end);
    changed.push(...literal.tools);
  }
  return { text, changed: tools.filter((tool) => changed.includes(tool)) };
}

function rel(absolute) {
  return relative(REPO_ROOT, absolute).split("\\").join("/");
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd: REPO_ROOT, encoding: "utf8" });
  return result.error ? { code: null, output: String(result.error.message) } : { code: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function gitStatus(absolute) {
  const result = run("git", ["status", "--porcelain=v1", "--untracked-files=all", "--", rel(absolute)]);
  return result.code === 0 ? result.output.trim() : null;
}

/** The dispatcher family matchers of a hooks.json text. */
export function familyTokens(hooksText) {
  const entries = JSON.parse(hooksText)?.hooks?.PreToolUse;
  if (!Array.isArray(entries)) throw new Error("hooks.PreToolUse is not an array");
  return new Set(entries.filter((entry) => entry.hooks?.some((hook) => String(hook.command).includes("/hooks/pretool-dispatch.mjs"))).flatMap((entry) => String(entry.matcher).split("|")));
}

const failures = [];
let checked = 0;
function check(label, fn) {
  checked += 1;
  let outcome;
  try { outcome = fn(); } catch (error) { outcome = { ok: false, detail: String(error?.message ?? error) }; }
  console.log(`  [${outcome.ok ? "PASS" : "FAIL"}] ${label}${outcome.detail ? ` -- ${outcome.detail}` : ""}`);
  if (!outcome.ok) failures.push(label);
  return outcome;
}

async function listsOf(path) {
  const table = await import(`${pathToFileURL(path).href}?wire=${Date.now()}`);
  return JSON.parse(JSON.stringify(table.TOOLS));
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--check");
  if (argv.some((item) => item !== "--check")) {
    console.error("Usage: node harness/scripts/wire-dispatch-budget-hook.mjs [--check]");
    return 2;
  }
  const tablePath = join(REPO_ROOT, TABLE_RELATIVE_PATH);
  const hooksPath = join(REPO_ROOT, HOOKS_RELATIVE_PATH);
  console.log("wire-dispatch-budget-hook -- preconditions");
  check("the table and hooks.json exist", () => ({ ok: existsSync(tablePath) && existsSync(hooksPath), detail: `${TABLE_RELATIVE_PATH}, ${HOOKS_RELATIVE_PATH}` }));
  if (failures.length > 0) return report(dryRun);
  const original = readFileSync(tablePath, "utf8");
  let planned = null;
  check("the table parses and the wiring plan is computed", () => { planned = addGuardToTools(original, GUARD_ID, TOOLS_TO_WIRE, { position: "front" }); return { ok: true, detail: planned.changed.length === 0 ? "already wired for every tool" : `will add to ${planned.changed.join(", ")}` }; });
  check("the table is unmodified in git", () => { const status = gitStatus(tablePath); return status === "" ? { ok: true, detail: "clean" } : { ok: false, detail: `refusing to touch a modified table: ${status}` }; });
  check("every tool to wire is named by a dispatcher family matcher of hooks.json", () => {
    const tokens = familyTokens(readFileSync(hooksPath, "utf8"));
    const unrouted = TOOLS_TO_WIRE.filter((tool) => !tokens.has(tool));
    return unrouted.length === 0 ? { ok: true, detail: `${TOOLS_TO_WIRE.length} tools` } : { ok: false, detail: `no family matcher names ${unrouted.join(", ")}: a row for a tool nothing routes protects nothing` };
  });
  check("guard script exists", () => ({ ok: existsSync(join(REPO_ROOT, GUARD_RELATIVE_PATH)), detail: GUARD_RELATIVE_PATH }));
  check("guard suite passes right now", () => { const result = run(process.execPath, [join(REPO_ROOT, GUARD_SUITE_RELATIVE_PATH)]); return result.code === 0 ? { ok: true, detail: "exit 0" } : { ok: false, detail: `exit ${result.code}\n${result.output.trim()}` }; });
  check("guard suite is registered in Verify", () => ({ ok: readFileSync(join(REPO_ROOT, "harness", "scripts", "verify.mjs"), "utf8").includes(VERIFY_SUITE_NAME), detail: VERIFY_SUITE_NAME }));
  if (failures.length > 0) return report(dryRun);
  if (planned.changed.length === 0) { console.log("\nAlready wired for every tool. Nothing was written."); return 0; }
  if (dryRun) { console.log(`\nDry run: ${checked} checks, all green. Nothing was written. Re-run without --check to apply.`); return 0; }

  console.log("\nwire-dispatch-budget-hook -- applying");
  const before = await listsOf(tablePath);
  writeFileSync(tablePath, planned.text);
  const problems = [];
  try {
    const after = await listsOf(tablePath);
    for (const tool of Object.keys(before)) {
      const wantedHere = TOOLS_TO_WIRE.includes(tool);
      const expected = wantedHere && !before[tool].includes(GUARD_ID) ? [GUARD_ID, ...before[tool]] : before[tool];
      if (JSON.stringify(after[tool]) !== JSON.stringify(expected)) problems.push(`TOOLS.${tool} is ${JSON.stringify(after[tool])}, expected ${JSON.stringify(expected)}`);
    }
    for (const tool of TOOLS_TO_WIRE) if (after[tool]?.filter((id) => id === GUARD_ID).length !== 1) problems.push(`${tool} does not carry ${GUARD_ID} exactly once`);
  } catch (error) {
    problems.push(`the patched table no longer imports: ${String(error?.message ?? error)}`);
  }
  if (problems.length > 0) {
    writeFileSync(tablePath, original);
    console.error("\n  [FAIL] post-write verification failed; the table was restored to its original bytes:");
    for (const problem of problems) console.error(`    - ${problem}`);
    return 1;
  }
  console.log("  [PASS] the table imports, the guard is present exactly once for every tool, and no other list changed");
  console.log("\nWired and verified. Next: review `git diff`, commit, sync the local marketplace copy and reload plugins (a running session has loaded the old table).");
  return 0;
}

function report(dryRun) {
  console.error(`\n${failures.length} of ${checked} checks failed:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(dryRun ? "\nDry run: nothing was written." : "\nNothing was written.");
  return 1;
}

// Only run when invoked as a program; importing this module (wire-slicing-hook.mjs, the suite) must not execute it.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main());
}
