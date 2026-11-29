#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Suite for the two guard-wiring tools (wire-dispatch-budget-hook.mjs, wire-slicing-hook.mjs) after C71 S3 (ADR-0127 Decision 2).
 *
 * WHY IT EXISTS. hooks.json no longer holds one entry per guard, so the tools no longer insert an anchored text block into it: they add the
 * guard id to the TOOLS lists of the dispatcher table (hooks/pretool-guard-table.mjs). The failure classes the suite pins: a second run that
 * duplicates the id (the old text-search predicate answered "no" on a manifest that plainly contained the entry); a patch of a list shared
 * with a tool that was not meant to be wired; a row for a tool no family matcher routes (the NotebookEdit failure again); a post-write failure
 * that leaves the table half-written. The patch is performed on in-memory copies of the real table; the live files are only read.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  GUARD_ID,
  HOOKS_RELATIVE_PATH,
  SURFACE_ID,
  TABLE_RELATIVE_PATH,
  TOOLS_TO_WIRE,
  addGuardToTools,
  familyTokens,
} from "./wire-dispatch-budget-hook.mjs";
import {
  GUARD_ID as SLICING_GUARD_ID,
  SURFACE_ID as SLICING_SURFACE_ID,
  TOOLS_TO_WIRE as SLICING_TOOLS,
  applyWiring as applySlicingWiring,
  preflight as slicingPreflight,
  transformTable as transformSlicingTable,
} from "./wire-slicing-hook.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TABLE_PATH = join(REPO_ROOT, TABLE_RELATIVE_PATH);
const HOOKS_PATH = join(REPO_ROOT, HOOKS_RELATIVE_PATH);
const table = readFileSync(TABLE_PATH, "utf8");

// The table as it looks WITHOUT the guard: every TOOLS list that names it loses the id (the inverse of the patch, so the patch must restore the bytes).
const withoutBudget = table.replace('SendMessage: ["dispatch-budget"]', "SendMessage: []").replaceAll('["dispatch-budget", ', "[");
const withoutSlicing = table.replaceAll(', "slicing"]', "]");

test("WDB01: the live table already wires the dispatch-budget guard for every tool the budget counts, and the patch is a no-op there", () => {
  const { text, changed } = addGuardToTools(table, GUARD_ID, TOOLS_TO_WIRE, { position: "front" });
  assert.deepEqual(changed, []);
  assert.equal(text, table);
});

test("WDB02: on a table without the guard the patch adds it to exactly the briefed tools and restores the live bytes", () => {
  assert.notEqual(withoutBudget, table, "the fixture must differ from the live table");
  const { text, changed } = addGuardToTools(withoutBudget, GUARD_ID, TOOLS_TO_WIRE, { position: "front" });
  // Task keeps the guard (it runs second there, after guard-dispatch, which the fixture leaves alone): every other tool gains it.
  assert.deepEqual([...changed].sort(), TOOLS_TO_WIRE.filter((tool) => tool !== "Task").sort());
  assert.equal(text, table);
});

test("WDB03: a second run cannot duplicate the id (idempotency is decided on the parsed list)", () => {
  const once = addGuardToTools(withoutBudget, GUARD_ID, TOOLS_TO_WIRE, { position: "front" }).text;
  const twice = addGuardToTools(once, GUARD_ID, TOOLS_TO_WIRE, { position: "front" });
  assert.deepEqual(twice.changed, []);
  assert.equal(twice.text, once);
  assert.equal(once.split(`"${GUARD_ID}"`).length, table.split(`"${GUARD_ID}"`).length, "the id occurs exactly as often as in the live table");
});

test("WDB04: a list shared with a tool that is not to be wired is never patched", () => {
  assert.throws(() => addGuardToTools(withoutBudget, GUARD_ID, ["Edit"], { position: "front" }), /also serves .*Write.*which is not to be wired/u);
});

test("WDB05: a tool the table does not know fails closed, and so does a table without a TOOLS block", () => {
  assert.throws(() => addGuardToTools(table, GUARD_ID, ["NoSuchTool"]), /no TOOLS entry for NoSuchTool/u);
  assert.throws(() => addGuardToTools("export const GUARDS = {};\n", GUARD_ID, ["Edit"]), /TOOLS block/u);
});

test("WDB06: every tool to wire is named by a dispatcher family matcher of hooks.json, and a manifest that omits one is detected", () => {
  const live = readFileSync(HOOKS_PATH, "utf8");
  const tokens = familyTokens(live);
  for (const tool of [...TOOLS_TO_WIRE, ...SLICING_TOOLS]) assert.ok(tokens.has(tool), `${tool} is routed by a family matcher`);
  const parsed = JSON.parse(live);
  const dispatcher = parsed.hooks.PreToolUse.find((entry) => entry.matcher === "WebFetch|WebSearch|SendMessage");
  dispatcher.matcher = "WebFetch|WebSearch";
  assert.equal(familyTokens(JSON.stringify(parsed)).has("SendMessage"), false, "RED proof: dropping SendMessage from its family matcher is visible");
});

test("WDB07: the live table lists the budget guard exactly once for each tool to wire (read through the module, not through text)", async () => {
  const live = await import(`${pathToFileURL(TABLE_PATH).href}?suite=wdb07`);
  for (const tool of TOOLS_TO_WIRE) assert.equal(live.TOOLS[tool].filter((id) => id === GUARD_ID).length, 1, tool);
});

test("WDB08: the re-pointed surface ids name the table row, not hooks.json", () => {
  assert.equal(SURFACE_ID, `table:${TABLE_RELATIVE_PATH}:TOOLS:dispatch-budget`);
  assert.equal(SLICING_SURFACE_ID, `table:${TABLE_RELATIVE_PATH}:TOOLS:slicing`);
});

// --- Attended slicing-hook wiring -----------------------------------------

function freshSlicingFixture({ wired = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "wire-slicing-hook-"));
  const tablePath = join(root, TABLE_RELATIVE_PATH);
  mkdirSync(dirname(tablePath), { recursive: true });
  const source = wired ? table : withoutSlicing;
  writeFileSync(tablePath, source, "utf8");
  return { root, tablePath, source };
}

test("WSH01: preview transformation adds the slicing guard last to exactly Task, Agent, Workflow and TodoWrite and reproduces the live table", () => {
  assert.notEqual(withoutSlicing, table);
  const transformed = transformSlicingTable(withoutSlicing);
  assert.deepEqual([...transformed.changed].sort(), [...SLICING_TOOLS].sort());
  assert.equal(transformed.tableText, table);
  assert.equal(transformSlicingTable(table).alreadyWired, true);
  assert.equal(SLICING_GUARD_ID, "slicing");
});

test("WSH02: a malformed table fails closed instead of being guessed at", () => {
  assert.throws(() => transformSlicingTable("export const GUARDS = {};\n"), /TOOLS block/u);
  assert.throws(() => transformSlicingTable(withoutSlicing.replace("Workflow: SLICED_DISPATCH", "Workflow: UNKNOWN_LIST")), /UNKNOWN_LIST behind TOOLS\.Workflow was not found/u);
});

test("WSH03: an injected post-write failure restores the original table byte-for-byte", () => {
  const fixture = freshSlicingFixture();
  try {
    assert.throws(
      () => applySlicingWiring(fixture.root, { postCheckFn: () => ({ ok: false, detail: "fault injection" }) }),
      /the original table bytes were restored/u,
    );
    assert.equal(readFileSync(fixture.tablePath, "utf8"), fixture.source);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("WSH04: contained apply is idempotent after a successful post-check", () => {
  const fixture = freshSlicingFixture();
  try {
    assert.deepEqual(applySlicingWiring(fixture.root, { postCheckFn: () => ({ ok: true, detail: "fixture" }) }), { alreadyWired: false, restored: false });
    assert.equal(readFileSync(fixture.tablePath, "utf8"), table);
    assert.deepEqual(applySlicingWiring(fixture.root, { postCheckFn: () => ({ ok: true, detail: "fixture" }) }), { alreadyWired: true, restored: false });
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("WSH05: an already-wired contained table is accepted and remains idempotent", () => {
  const fixture = freshSlicingFixture({ wired: true });
  try {
    assert.deepEqual(applySlicingWiring(fixture.root, { postCheckFn: () => ({ ok: true, detail: "fixture" }) }), { alreadyWired: true, restored: false });
    assert.equal(readFileSync(fixture.tablePath, "utf8"), table);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("WSH06: a dirty table preimage refuses before an attended apply", () => {
  const result = slicingPreflight(REPO_ROOT, {
    runSuite: false,
    gitStatusFn: (_root, path) => path === TABLE_RELATIVE_PATH ? " M plugins/pipeline-core/hooks/pretool-guard-table.mjs" : "",
  });
  assert.equal(result.ok, false);
  assert.ok(result.failures.includes("the table is unmodified in git"));
});
