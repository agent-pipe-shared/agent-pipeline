// SPDX-License-Identifier: SUL-1.0
// Check for AC-264 / slice C75-RC: the runner comparison (net time and tokens per phase, governed vs native).
// Asserts the deliverables exist and hold their promised shape; it never reads a transcript or a consumer project.
// usage: node --test --test-timeout=120000 specs/sprint-alfred-epic/evidence/runner-compare/runner-compare.check.test.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", "..", "..");
const TOOL = resolve(ROOT, "scripts", "greenfield-watch", "gf-phase-cost.mjs");
const REPORT = resolve(HERE, "report.md");
const RAW = resolve(HERE, "raw.json");
const PHASES = ["setup", "design", "implementation", "verify", "review", "close"];
const RUNNERS = ["antigravity", "codex", "claude"];

function readText(path) {
  assert.ok(existsSync(path), `missing deliverable: ${path.slice(ROOT.length + 1)}`);
  return readFileSync(path, "utf8");
}
// Section of report.md starting at the heading that matches `re`, up to the next heading of the same or a higher level.
function section(text, re) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^#{1,6}\s/u.test(l) && re.test(l));
  assert.ok(start >= 0, `report.md has no heading matching ${re}`);
  const level = lines[start].match(/^#+/u)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const m = lines[i].match(/^(#+)\s/u);
    if (m && m[1].length <= level) { end = i; break; }
  }
  return lines.slice(start, end).join("\n");
}
const tableRows = (s) => s.split("\n").filter((l) => /^\|/u.test(l) && !/^\|\s*-/u.test(l));

test("gf-phase-cost.mjs --help prints its usage and exits 0", () => {
  assert.ok(existsSync(TOOL), "scripts/greenfield-watch/gf-phase-cost.mjs is missing");
  const r = spawnSync(process.execPath, [TOOL, "--help"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /usage:/iu);
  assert.match(r.stdout, /--partial/u);
  for (const runner of RUNNERS) assert.match(r.stdout, new RegExp(runner, "iu"));
});

test("gf-phase-cost.mjs does not use child_process", () => {
  assert.ok(existsSync(TOOL), "scripts/greenfield-watch/gf-phase-cost.mjs is missing");
  assert.doesNotMatch(readFileSync(TOOL, "utf8"), /child_process/u);
});

test("raw.json parses and holds six runs, the Claude governed one marked partial", () => {
  const raw = JSON.parse(readText(RAW));
  assert.ok(Array.isArray(raw.runs), "raw.json.runs must be an array");
  assert.equal(raw.runs.length, 6);
  for (const runner of RUNNERS) {
    for (const mode of ["governed", "native"]) {
      const run = raw.runs.find((r) => r.runner === runner && r.mode === mode);
      assert.ok(run, `no run for ${runner} ${mode}`);
      const expectPartial = runner === "claude" && mode === "governed";
      assert.equal(run.partial, expectPartial, `${runner} ${mode} partial flag`);
      for (const k of ["wallClockMin", "humanWaitMin", "netMin"]) assert.equal(typeof run[k], "number", `${runner} ${mode} ${k}`);
      assert.deepEqual(Object.keys(run.phases), PHASES, `${runner} ${mode} phases`);
      let net = 0;
      let total = 0;
      for (const p of PHASES) {
        const ph = run.phases[p];
        assert.equal(typeof ph.netMin, "number", `${runner} ${mode} ${p}.netMin`);
        for (const k of ["input", "cacheRead", "cacheWrite", "output", "total"]) assert.equal(typeof ph.tokens[k], "number", `${runner} ${mode} ${p}.tokens.${k}`);
        net += ph.netMin;
        total += ph.tokens.total;
      }
      assert.ok(Math.abs(net - run.netMin) < 0.2, `${runner} ${mode}: phase net minutes ${net} must sum to netMin ${run.netMin}`);
      assert.equal(total, run.totalTokens, `${runner} ${mode}: phase tokens must sum to totalTokens`);
      assert.ok(Array.isArray(run.sources) && run.sources.length > 0, `${runner} ${mode} must list its sources`);
    }
  }
});

test("report.md has a governed-vs-native table per runner, the summary table and the method section", () => {
  const text = readText(REPORT);
  for (const [runner, re] of [["Antigravity", /Antigravity/u], ["Codex", /Codex/u], ["Claude Code", /Claude Code/u]]) {
    const s = section(text, new RegExp(`^#{2,3}\\s.*${re.source}`, "u"));
    const rows = tableRows(s);
    assert.ok(rows.length >= 7, `${runner}: table needs a header plus six phase rows`);
    for (const label of ["Setup", "Design", "Implementation", "Verify", "Review", "Close"]) assert.ok(rows.some((l) => l.includes(label)), `${runner}: no ${label} row`);
    assert.match(s, /governed/iu);
    assert.match(s, /native/iu);
    assert.match(rows[0], /net min/iu);
    assert.match(rows[0], /cache read/iu);
    assert.match(rows[0], /cache write/iu);
  }
  const summary = section(text, /^#{2,3}\s.*Summary/u);
  const srows = tableRows(summary);
  assert.ok(srows.length >= 7, "summary table needs a header plus six run rows");
  for (const col of [/wall/iu, /human wait/iu, /net/iu, /tokens/iu]) assert.match(srows[0], col);
  const obs = section(text, /^#{2,3}\s.*Observations/u);
  const items = obs.split("\n").filter((l) => /^(\d+\.|-)\s/u.test(l));
  assert.ok(items.length >= 5 && items.length <= 10, `observations: ${items.length} items, expected 5-10`);
  assert.ok(items.every((l) => /\d/u.test(l)), "every observation carries a number");
  const method = section(text, /^#{2,3}\s.*Method/u);
  for (const word of [/net time/iu, /phase/iu, /heuristic/iu, /partial/iu, /gap/iu]) assert.match(method, word);
});

test("project folder names and the user name stay out of report.md outside the method section, and out of raw.json keys", () => {
  const text = readText(REPORT);
  const method = section(text, /^#{2,3}\s.*Method/u);
  const outside = text.replace(method, "");
  assert.doesNotMatch(outside, /TabletApp|070[_-]15|none[_-]1/u, "project folder name outside the method section");
  assert.doesNotMatch(text, /\/mnt\/c\/Users\/(?!<user>)/u, "a real user name in a path");
  const rawText = readText(RAW);
  assert.doesNotMatch(rawText, /TabletApp/u, "project folder name in raw.json");
  assert.doesNotMatch(rawText, /\/mnt\/c\/Users\/(?!<user>)/u, "a real user name in a path in raw.json");
  assert.doesNotMatch(rawText, /\/home\/[a-z0-9_.-]+\//u, "a home directory in raw.json");
});
