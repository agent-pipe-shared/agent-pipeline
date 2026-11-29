#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Attended operator tool for the Claude slicing-hook registration.
 *
 * C71 S3 (ADR-0127 Decision 2): hooks.json registers one dispatcher process per tool family and the slicing advisory is the `slicing` row of
 * `plugins/pipeline-core/hooks/pretool-guard-table.mjs` (TOOLS: tool -> guard ids in run order). Wiring it therefore adds the guard id `slicing`
 * to the TOOLS list of Task, Agent, Workflow and TodoWrite, idempotently (the same table-row patch as wire-dispatch-budget-hook.mjs, whose
 * `addGuardToTools` this uses). The tool deliberately does not share the apply-pending-protected-edits applier: the table decides which guards
 * run, and is only changed by the human who runs this command after reviewing its preview. The companion worktree-isolation and
 * handover-size guards are already in their rows; this tool has no companion action for them. It touches neither hooks.json nor the inventory.
 *
 * Run `node harness/scripts/wire-slicing-hook.mjs --preview` before the attended apply. `--check` is the terse read-only preflight;
 * `--preview` additionally constructs and validates the changed table in memory. With no flag, the tool applies the one file and validates it,
 * restoring the original bytes if a post-write check fails.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { TABLE_RELATIVE_PATH, addGuardToTools } from "./wire-dispatch-budget-hook.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export { TABLE_RELATIVE_PATH };
export const GUARD_ID = "slicing";
export const TOOLS_TO_WIRE = ["Task", "Agent", "Workflow", "TodoWrite"];
export const MATCHER = TOOLS_TO_WIRE.join("|");
// The re-pointed surface id: the table row, not hooks.json (the inventory discovers hook surfaces from the manifests only, see the notes).
export const SURFACE_ID = `table:${TABLE_RELATIVE_PATH}:TOOLS:${GUARD_ID}`;
const GUARD_RELATIVE_PATH = "plugins/pipeline-core/hooks/guard-slicing.mjs";
const GUARD_SUITE_RELATIVE_PATH = "plugins/pipeline-core/hooks/guard-slicing.test.mjs";
const VERIFY_RELATIVE_PATH = "harness/scripts/verify.mjs";
const VERIFY_SUITE_NAME = "guard-slicing-tests";

function pathAt(root, path) {
  return join(root, ...path.split("/"));
}

export function transformTable(source) {
  const { text, changed } = addGuardToTools(source, GUARD_ID, TOOLS_TO_WIRE, { position: "back" });
  const again = addGuardToTools(text, GUARD_ID, TOOLS_TO_WIRE, { position: "back" });
  if (again.changed.length !== 0 || again.text !== text) throw new Error("the table patch is not idempotent");
  return { alreadyWired: changed.length === 0, tableText: text, changed };
}

function gitStatus(root, relativePath) {
  try {
    return execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all", "--", relativePath], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function runNodeTest(root, relativePath) {
  try {
    execFileSync(process.execPath, ["--test", pathAt(root, relativePath)], { cwd: root, encoding: "utf8", stdio: "pipe" });
    return { ok: true, detail: "exit 0" };
  } catch (error) {
    return { ok: false, detail: `exit ${error.status ?? "unavailable"}: ${String(error.stderr ?? error.message).trim()}` };
  }
}

function check(label, fn, failures) {
  try {
    const result = fn();
    console.log(`  [${result.ok ? "PASS" : "FAIL"}] ${label}${result.detail ? ` -- ${result.detail}` : ""}`);
    if (!result.ok) failures.push(label);
    return result.ok;
  } catch (error) {
    console.log(`  [FAIL] ${label} -- ${String(error.message ?? error)}`);
    failures.push(label);
    return false;
  }
}

export function preflight(root = REPO_ROOT, { runSuite = true, requireClean = true, gitStatusFn = gitStatus } = {}) {
  const failures = [];
  const tablePath = pathAt(root, TABLE_RELATIVE_PATH);
  console.log("wire-slicing-hook -- preconditions");
  check("the dispatcher table exists", () => ({ ok: existsSync(tablePath), detail: TABLE_RELATIVE_PATH }), failures);
  let originalTable = "";
  check("the table parses and the wiring plan is computed", () => {
    originalTable = readFileSync(tablePath, "utf8");
    const plan = transformTable(originalTable);
    return { ok: true, detail: plan.alreadyWired ? "already wired for Task, Agent, Workflow and TodoWrite" : `will add to ${plan.changed.join(", ")}` };
  }, failures);
  if (requireClean) check("the table is unmodified in git", () => {
    const status = gitStatusFn(root, TABLE_RELATIVE_PATH);
    return { ok: status === "", detail: status === "" ? "clean" : `refusing to overwrite: ${TABLE_RELATIVE_PATH}` };
  }, failures);
  check("slicing guard and its suite exist", () => ({ ok: existsSync(pathAt(root, GUARD_RELATIVE_PATH)) && existsSync(pathAt(root, GUARD_SUITE_RELATIVE_PATH)), detail: GUARD_RELATIVE_PATH }), failures);
  check("slicing suite is registered in Verify", () => ({ ok: readFileSync(pathAt(root, VERIFY_RELATIVE_PATH), "utf8").includes(VERIFY_SUITE_NAME), detail: VERIFY_SUITE_NAME }), failures);
  if (runSuite) check("existing slicing suite passes", () => runNodeTest(root, GUARD_SUITE_RELATIVE_PATH), failures);
  return { ok: failures.length === 0, failures, originalTable };
}

function writeAtomically(path, content) {
  const temporary = `${path}.wire-slicing-${process.pid}.tmp`;
  try {
    writeFileSync(temporary, content, "utf8");
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) rmSync(temporary, { force: true });
  }
}

export function applyWiring(root = REPO_ROOT, dependencies = {}) {
  const read = dependencies.readFileSyncFn ?? readFileSync;
  const write = dependencies.writeAtomicallyFn ?? writeAtomically;
  const postCheck = dependencies.postCheckFn ?? (() => runNodeTest(root, GUARD_SUITE_RELATIVE_PATH));
  const tablePath = pathAt(root, TABLE_RELATIVE_PATH);
  const originalTable = read(tablePath, "utf8");
  const transformed = transformTable(originalTable);
  if (transformed.alreadyWired) return { alreadyWired: true, restored: false };
  try {
    write(tablePath, transformed.tableText);
    const post = postCheck();
    if (!post.ok) throw new Error(`post-write validation failed: ${post.detail}`);
    if (!transformTable(read(tablePath, "utf8")).alreadyWired) throw new Error("post-write table does not report the slicing wiring");
    return { alreadyWired: false, restored: false };
  } catch (error) {
    write(tablePath, originalTable);
    throw new Error(`${String(error.message ?? error)}; the original table bytes were restored`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const preview = args.includes("--preview");
  const checkOnly = args.includes("--check");
  if (args.some((arg) => arg !== "--preview" && arg !== "--check") || (preview && checkOnly)) {
    console.error("Expected exactly one of --preview or --check, or no argument to apply.");
    return 2;
  }
  const preflightResult = preflight();
  if (!preflightResult.ok) {
    console.error(`\n${preflightResult.failures.length} precondition(s) failed. Nothing was written.`);
    return 1;
  }
  const transformed = transformTable(preflightResult.originalTable);
  if (preview) {
    console.log("\nPreview validated in memory. Nothing was written.");
    console.log(`  table: ${TABLE_RELATIVE_PATH}`);
    console.log(`  guard id ${GUARD_ID} added (last) to: ${TOOLS_TO_WIRE.join(", ")}`);
    console.log(transformed.alreadyWired ? "  state: already wired" : "  state: ready for attended apply");
    return 0;
  }
  if (checkOnly) {
    console.log(`\nCheck passed. ${transformed.alreadyWired ? "Already wired." : "Run again with no argument for the attended apply."}`);
    return 0;
  }
  try {
    const applied = applyWiring();
    console.log(applied.alreadyWired ? "\nAlready wired. Nothing was written." : "\nWired and validated.");
    return 0;
  } catch (error) {
    console.error(`\n${String(error.message ?? error)}`);
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main());
