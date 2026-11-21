// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w566-trust-anchor-slice2-owner-core.patch (candidate 33, trust-anchor slice 2, ADR-0108; closest accepted
// criterion AC-108, Spec unchanged). Plain node:test: no producer, no product run. It reads the patch text only, because the patch is
// stacked on the candidate 33 chain (directly on trust-anchor slice 1) and none of its code exists in a plain checkout.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w566-trust-anchor-slice2-owner-core.patch");
const CORE = "plugins/pipeline-core/lib/pipeline-state-authority-core.mjs";
const FACADE = "plugins/pipeline-core/scripts/pipeline-state.mjs";
const CALIBRATION = "plugins/pipeline-core/lib/calibration-verify-commit-transition.mjs";
const BOUNDARY = "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs";
const REGISTRY = "plugins/pipeline-core/lib/session-authority-registry.mjs";
const KERNEL = "plugins/pipeline-core/lib/guard-maintenance-window.mjs";
const THREAT = "docs/guard-maintenance-window-threat-model.md";
const CONTINUITY = "plugins/pipeline-core/lib/onboarding-continuity.mjs";
// The write list of the briefing. The one suite whose cases follow the moved code (the R1 list, N1 to N6, the homes of the two moved
// cells) is the boundary suite, which is on that list already, so the tests-follow-the-new-structure rule adds no further path.
const ALLOWED = new Set([CORE, FACADE, CALIBRATION, BOUNDARY, REGISTRY, KERNEL, THREAT, CONTINUITY]);
const CELL = "stateAuthorityInvocation";
const WITNESSES = "validatedCalibrationSourceWitnesses";
const PORT_METHODS = ["bindCalibrationWitness", "current", "dropCalibrationWitness", "install"];

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;
const sections = (text) => text.split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const fileOf = (part) => /^diff --git a\/(\S+) b\/\S+$/mu.exec(part.split("\n")[0])?.[1] ?? "";
const sectionOf = (text, file) => sections(text).find((part) => fileOf(part) === file) ?? "";
const added = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
const removed = (part) => part.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).map((line) => line.slice(1));
const count = (lines, needle) => lines.reduce((sum, line) => sum + line.split(needle).length - 1, 0);

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(readFileSync(PATCH).length > 0);
});

test("the patch touches only the briefed files", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});

test("the patch creates the owner core in lib/ with the cell, the witness map, the inspector and the key-opened port of four methods", () => {
  const section = sectionOf(patchText(), CORE);
  assert.match(section, /^new file mode /mu, "the owner core is a new file");
  assert.deepEqual(removed(section), []);
  const core = added(section).join("\n");
  const specifiers = [...core.matchAll(/^import\s[^\n]*?from\s*["']([^"']+)["'];?$/gmu)].map((match) => match[1]);
  assert.ok(specifiers.length > 0, "the owner core imports the key predicate");
  for (const specifier of specifiers) assert.match(specifier, /^(?:\.\/[A-Za-z0-9.-]+\.mjs|node:[a-z_/]+)$/u, `the owner core imports only lib/ or node: specifiers: ${specifier}`);
  assert.equal(core.split(/^import\b/mu).length - 1, specifiers.length, "every import statement of the owner core is a named import that was read above");
  assert.doesNotMatch(core, /\bimport\s*\(|\brequire\s*\(|createRequire|getBuiltinModule|process\s*\.\s*binding/u, "the owner core loads no module another way");
  assert.ok(core.includes('import { isStateAuthorityOwnerKey } from "./pipeline-state-authority-owner-slot.mjs";'), "the key predicate comes from the owner slot");
  const exportLines = core.split("\n").filter((line) => /\bexport\b/u.test(line));
  assert.deepEqual(exportLines.map((line) => /^export function ([A-Za-z]+)\(/u.exec(line)?.[1] ?? line).sort(),
    ["inspectValidatedCalibrationSourceWitness", "openStateAuthorityOwnerPort"], "the owner core exports exactly two function declarations (no cell, no map, no re-export, no constant)");
  assert.match(core, new RegExp(`^let ${CELL} = null;$`, "mu"), "the invocation cell is a private binding of the owner core");
  assert.match(core, new RegExp(`^const ${WITNESSES} = new WeakMap\\(\\);$`, "mu"), "the witness map is a private binding of the owner core");
  assert.match(core, /if \(!isStateAuthorityOwnerKey\(key\)\) \{/u, "the open admits the owner key alone");
  assert.ok(core.includes('"PS-AUTHORITY-OWNER-FOREIGN"') && core.includes('"StateAuthorityOwnerError"'), "another value is the typed FOREIGN refusal");
  const port = /Object\.freeze\(\{\n([\s\S]*?)\n\s*\}\);/u.exec(core);
  assert.ok(port, "the port is one frozen object literal");
  assert.deepEqual([...port[1].matchAll(/^\s+([A-Za-z]+)\(/gmu)].map((match) => match[1]).sort(), PORT_METHODS, "the port has exactly the four methods of slice 2");
  assert.doesNotMatch(core, new RegExp(`return[^\\n;]*${WITNESSES}`, "u"), "nothing returns the witness map or the result of a call on it");
  assert.equal(core.split(`return ${CELL}`).length - 1, 1, "the cell is handed out by current() alone");
});

test("the inspector, the cell and the witness map move byte for byte, and the facade re-exports the inspector", () => {
  const text = patchText();
  const [plus, minus] = [added(sectionOf(text, FACADE)), removed(sectionOf(text, FACADE))];
  const start = minus.indexOf(`const ${WITNESSES} = new WeakMap();`);
  assert.ok(start >= 0, "the facade loses the witness map");
  const moved = minus.slice(start, start + 10);
  assert.equal(moved[1], `let ${CELL} = null;`, "the facade no longer declares the invocation cell");
  assert.equal(moved[2], "export function inspectValidatedCalibrationSourceWitness(witness) {");
  assert.equal(moved[9], "}");
  assert.ok(added(sectionOf(text, CORE)).join("\n").includes(moved.join("\n")), "the ten moved lines stand in the owner core unchanged and in the same order");
  assert.ok(plus.includes('export { inspectValidatedCalibrationSourceWitness } from "../lib/pipeline-state-authority-core.mjs";'), "the facade re-exports the inspector");
  assert.ok(plus.includes('import { openStateAuthorityOwnerPort } from "../lib/pipeline-state-authority-core.mjs";'));
  assert.equal(count(plus, "openStateAuthorityOwnerPort("), 1, "the facade opens the port at one place");
  assert.equal(plus.filter((line) => /^export\b/u.test(line)).length, 1, "the re-export of the inspector is the facade's only added export");
});

test("every cell site of the facade becomes a port call, and install stands only where the cell was assigned before", () => {
  const section = sectionOf(patchText(), FACADE);
  const [plus, minus] = [added(section), removed(section)];
  for (const name of [CELL, WITNESSES]) assert.equal(count(plus, name), 0, `no added facade line names ${name}`);
  assert.ok(count(minus, CELL) >= 35, `the removed facade lines name the cell ${count(minus, CELL)} times`);
  const assigned = (lines, value) => lines.filter((line) => new RegExp(`${CELL}\\s*=\\s*${value};`, "u").test(line)).length;
  assert.deepEqual([assigned(minus, "frame"), assigned(minus, "previous")], [4, 2], "the facade assigned the cell at four frames and two restores");
  assert.deepEqual([count(plus, ".install("), count(plus, "stateAuthorityPort().install(frame)"), count(plus, "stateAuthorityPort().install(previous)")], [6, 4, 2],
    "install is called for exactly those four frames and two restores");
  assert.deepEqual([count(minus, `${WITNESSES}.set(`), count(minus, `${WITNESSES}.delete(`), count(plus, "stateAuthorityPort().bindCalibrationWitness("), count(plus, "stateAuthorityPort().dropCalibrationWitness(")], [1, 1, 1, 1],
    "the two witness sites become the two witness methods");
  assert.ok(count(plus, "stateAuthorityPort().current()") > 0, "the cell is read through current()");
  const accessor = plus.filter((line) => /(?<![\w$])stateAuthorityPort(?![\w$])/u.test(line));
  assert.equal(accessor.filter((line) => line === "function stateAuthorityPort() {").length, 1, "the port accessor is one unexported function declaration");
  const mentions = count(plus, "stateAuthorityPort");
  const calls = PORT_METHODS.reduce((sum, method) => sum + count(plus, `stateAuthorityPort().${method}(`), 0);
  assert.equal(mentions, 1 + calls, "every other mention of the accessor calls one of the four port methods at once: the port is never kept, passed on or returned");
  assert.equal(plus.filter((line) => line.includes('"PS-AUTHORITY-OWNER-UNREGISTERED"')).length, 1, "after a refused claim the accessor refuses with the typed UNREGISTERED code");
  assert.equal(plus.filter((line) => /cause:\s*stateAuthorityOwnerClaim\.refusal/u.test(line)).length, 1, "and carries the remembered refusal as its cause");
});

test("calibration-verify-commit-transition imports the inspector from the owner core and leaves the R1 list", () => {
  const text = patchText();
  const [plus, minus] = [added(sectionOf(text, CALIBRATION)), removed(sectionOf(text, CALIBRATION))];
  assert.deepEqual(minus, ['import { inspectValidatedCalibrationSourceWitness } from "../scripts/pipeline-state.mjs";'], "its one import of ../scripts/pipeline-state.mjs is removed");
  assert.deepEqual(plus, ['import { inspectValidatedCalibrationSourceWitness } from "./pipeline-state-authority-core.mjs";']);
  const boundary = sectionOf(text, BOUNDARY);
  assert.ok(removed(boundary).includes('  "calibration-verify-commit-transition.mjs",'), "the file leaves LIB_INVERSION_OFFENDERS");
  assert.equal(added(boundary).filter((line) => /^\s+"[a-z0-9-]+\.mjs",/u.test(line)).length, 0, "no entry is added to the R1 list");
  for (const part of sections(text)) {
    if (!fileOf(part).startsWith("plugins/pipeline-core/lib/")) continue;
    for (const line of added(part)) assert.doesNotMatch(line, /(?:from\s+|import\s*\(\s*)["']\.\.\/(?:scripts|hooks)\//u, `a new upward import in ${fileOf(part)}: ${line.trim()}`);
  }
});

test("the boundary suite keeps every case and gains the owner-port steps with the pinned four-method list", () => {
  const section = sectionOf(patchText(), BOUNDARY);
  const [plus, minus] = [added(section), removed(section)];
  const label = (line) => /^test\("((?:N\d(?: \(source\))?|R1|[A-Za-z0-9-]+))[ "]/u.exec(line)?.[1] ?? line;
  const dropped = minus.filter((line) => line.startsWith('test("')).map(label);
  const declared = plus.filter((line) => line.startsWith('test("')).map(label);
  for (const name of dropped) assert.ok(declared.includes(name), `the case ${name} is removed, not re-titled`);
  assert.ok(plus.some((line) => line.includes('methods: ["bindCalibrationWitness", "current", "dropCalibrationWitness", "install"]')), "the pinned port list equals the four methods of this slice");
  assert.ok(plus.some((line) => line.includes('["inspectValidatedCalibrationSourceWitness", "openStateAuthorityOwnerPort"]') && line.includes("coreExports")), "N1 pins the closed export list of the owner core");
  assert.ok(plus.some((line) => line.startsWith('test("the facade reaches the invocation cell and the calibration witness through the owner port alone')), "the source case for control slice C2 exists");
  assert.equal(count(plus, "t.skip(") + count(plus, "{ skip:") + count(plus, "test.skip("), 0, "no case is skipped");
});

test("the owner core joins the kernel list, the threat model, the participant row and both hand-kept source lists", () => {
  const text = patchText();
  assert.ok(added(sectionOf(text, KERNEL)).some((line) => line.trim() === `"${CORE}",`), "no kernel-list entry for the owner core");
  assert.deepEqual(removed(sectionOf(text, KERNEL)), [], "no kernel-list entry is removed");
  assert.ok(added(sectionOf(text, THREAT)).some((line) => line.includes("`lib/pipeline-state-authority-core.mjs`")), "no threat-model line for the owner core");
  assert.deepEqual(removed(sectionOf(text, THREAT)), [], "no threat-model line is removed");
  const registry = sectionOf(text, REGISTRY);
  const rows = added(registry).filter((line) => line.includes("['state-push-challenge',"));
  const before = removed(registry).filter((line) => line.includes("['state-push-challenge',"));
  assert.deepEqual([rows.length, before.length, added(registry).length, removed(registry).length], [1, 1, 1, 1], "the registry changes in that one line only");
  // A catalogue rebind, not a fresh registry: producer id, kinds and namespace ids of the row are untouched, only the source list grows by one.
  assert.equal(rows[0].slice(0, rows[0].lastIndexOf("[")), before[0].slice(0, before[0].lastIndexOf("[")));
  assert.equal(rows[0].replace("'lib/pipeline-state-authority-core.mjs',", ""), before[0], "the row gains the owner core and loses nothing");
  const [plus, minus] = [added(sectionOf(text, CONTINUITY)), removed(sectionOf(text, CONTINUITY))];
  assert.deepEqual([plus.length, minus.length], [2, 2], "the two hand-kept source lists change in one line each");
  assert.deepEqual(plus.map((line) => line.replace(",'pipeline-state-authority-core.mjs'", "")), minus, "each list gains the owner core and nothing else changes");
});

// APPLY RULE of the briefing: the patch is stacked on the candidate 33 chain and does not apply to a plain checkout. The case is
// reported as skipped, never as failed; it turns into a real assertion on the day the chain below it is applied.
test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
