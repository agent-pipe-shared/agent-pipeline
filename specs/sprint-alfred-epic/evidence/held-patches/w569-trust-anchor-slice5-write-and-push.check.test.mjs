// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w569-trust-anchor-slice5-write-and-push.patch (candidate 33, trust-anchor slice 5, ADR-0108; closest accepted
// criterion AC-108, Spec unchanged). Plain node:test: no producer, no product run. It reads the patch text only, because the patch is
// stacked on the candidate 33 chain (directly on trust-anchor slice 4) and none of its code exists in a plain checkout.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w569-trust-anchor-slice5-write-and-push.patch");
const CORE = "plugins/pipeline-core/lib/pipeline-state-authority-core.mjs";
const STATE_CORE = "plugins/pipeline-core/lib/pipeline-state-core.mjs";
const FACADE = "plugins/pipeline-core/scripts/pipeline-state.mjs";
const OBSERVERS = "plugins/pipeline-core/lib/session-authority-observers.mjs";
const BOUNDARY = "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs";
const PUSH_ANCHOR = "plugins/pipeline-core/scripts/pipeline-state-push-anchor.test.mjs";
// What the patch touches: the owner core, the lower module that takes the three pure functions, the facade, the observers and the two
// suites whose cases follow the moved code. The other five paths of the briefed list belong to a push split, which was not needed.
const TOUCHED = [CORE, STATE_CORE, FACADE, OBSERVERS, BOUNDARY, PUSH_ANCHOR];
const ALLOWED = [...TOUCHED, "plugins/pipeline-core/lib/pipeline-state-authority-push-core.mjs", "plugins/pipeline-core/lib/session-authority-registry.mjs", "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md", "plugins/pipeline-core/lib/onboarding-continuity.mjs"];
// The members of the design (slice 5): the entry table, the write brand map, the image reader, the write mint, the record reader, the
// four public write functions and all of the push challenge.
const MOVED = ["STATE_AUTHORITY_ENTRIES", "stateAuthorityWriteBrands", "stateAuthorityImage", "prepareStateAuthorityWrite", "ownedStateAuthorityWrite", "isOwnedStateAuthorityWriteHandle", "observeStateAuthorityWrite",
  "executeStateAuthorityWrite", "observeStateAuthorityWriteTerminal", "statePushPorts", "statePushPortBrands", "statePushOperations", "statePushExecutions", "statePushTerminals", "statePushWitnesses", "STATE_PUSH_NAMESPACE",
  "statePushOpaque", "statePushOwnedPort", "statePushFact", "statePushMembership", "statePushPending", "statePushBinding", "statePushOperation", "statePushObservation", "statePushLegacy", "statePushValidateInput",
  "createStatePushChallengeAuthorityProducerPort", "isOwnedStatePushChallengeAuthorityProducerPort", "statePushRun", "inspectOwnedStatePushWrite", "inspectOwnedStatePushTerminal", "statePushPrepareWitness",
  "statePushVerifyWitness", "statePushAfterWrite", "runStatePushSource"];
const PURE = ["canonicalJson", "parseExactFlags", "isBlank"];
// The eight names the facade published and still passes on, and the two read-only predicates over the entry table.
const PASSED_ON = ["isOwnedStateAuthorityWriteHandle", "observeStateAuthorityWrite", "executeStateAuthorityWrite", "observeStateAuthorityWriteTerminal", "createStatePushChallengeAuthorityProducerPort",
  "isOwnedStatePushChallengeAuthorityProducerPort", "inspectOwnedStatePushWrite", "inspectOwnedStatePushTerminal"];
const CORE_ADDED_EXPORTS = [...PASSED_ON, "isStateAuthorityEntry", "stateAuthorityEntryFor"].sort();
const PORT_METHODS = ["bindCalibrationWitness", "current", "dropCalibrationWitness", "install", "mintCompanion", "mintWrite", "ownedCompanion", "runPushSource", "sealCompanion"];
// How a removed facade line may reappear. In the owner core: unchanged up to indentation and up to the cell, which the core reads by
// name where the facade read it through the port; or with the repaired candidate reader, the registered State writer, the registered
// command source, the cell assigned by name where the push run called install, or the head of the one refresh loop, which the
// optimisation commit gave its member list as a parameter. In the facade: with a moved name replaced by its port method or predicate,
// or the open with its third function.
const CORE_REWRITES = [["gitCandidate(", "defaultGitCandidate("], ["result = writeState(", "result = stateAuthorityOwnerCallbacks.writeState("], ["stateAuthorityPort().install(frame)", "stateAuthorityInvocation=frame"],
  ["result=runStateSource(", "result=stateAuthorityOwnerCallbacks.runStateSource("], ["stateAuthorityPort().install(previous)", "stateAuthorityInvocation=previous"],
  ["for(const refresh of actual.members)", "for(const refresh of members)"]];
const FACADE_REWRITES = [["STATE_AUTHORITY_ENTRIES.has(", "isStateAuthorityEntry("], ["STATE_AUTHORITY_ENTRIES.get(", "stateAuthorityEntryFor("], ["prepareStateAuthorityWrite(", "stateAuthorityPort().mintWrite("],
  ["return runStatePushSource(", "return stateAuthorityPort().runPushSource("], ["{ runStateSource, syncNextActionDocs }", "{ runStateSource, syncNextActionDocs, writeState }"]];
// The guards of the write mint and its comparison with the State on disk, as the facade had them; the cell is read by name.
const WRITE_MINT_GUARD = ["  if (frame !== stateAuthorityInvocation || !frame.boundary", '    || (!frame.cataloguePresent && entry !== "state.set-phase-with-calibration")',
  "    || !frame.sourceDefaults || resolve(dir) !== frame.repository.primaryRoot", '    || (frame.push ? frame.sub !== "approve-push" || entry !== `state.approve-push.${frame.push.effect}`',
  "      : !STATE_AUTHORITY_ENTRIES.has(frame.sub) || entry !== frame.entry)) {", '    stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE", "state-source-entry-unavailable");',
  "  if (JSON.stringify(before.value) !== JSON.stringify(expectedState)) {", '    stateAuthorityFailure("SDC-AUTHORITY-CAS", "state-source-preimage-stale");'];

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;
const sections = (text) => text.split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const fileOf = (part) => /^diff --git a\/(\S+) b\/\S+$/mu.exec(part.split("\n")[0])?.[1] ?? "";
const sectionOf = (text, file) => sections(text).find((part) => fileOf(part) === file) ?? "";
const added = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
const removed = (part) => part.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).map((line) => line.slice(1));
const count = (lines, needle) => lines.reduce((sum, line) => sum + line.split(needle).length - 1, 0);
const declares = (lines, name) => lines.some((line) => new RegExp(`^(?:export )?(?:function|const|let|var) ${name}\\b`, "u").test(line));
const namesOf = (line) => line.slice(line.indexOf("{") + 1, line.indexOf("}")).split(",").map((entry) => entry.trim()).sort();

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(readFileSync(PATCH).length > 0);
});

test("the patch touches six files of the briefed list and creates none", () => {
  const files = [...new Set([...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]))].sort();
  assert.deepEqual(files, [...TOUCHED].sort());
  for (const file of files) assert.ok(ALLOWED.includes(file), `${file} is in the briefed list`);
  assert.doesNotMatch(patchText(), /^new file mode |^deleted file mode /mu, "no file is created or deleted: no push split, so no new lib file joins the kernel");
});

test("the facade no longer declares the moved names and the owner core declares each; the three pure functions stand in lib/pipeline-state-core.mjs", () => {
  const text = patchText();
  const [plus, minus] = [added(sectionOf(text, FACADE)), removed(sectionOf(text, FACADE))];
  const core = added(sectionOf(text, CORE));
  for (const name of MOVED) {
    assert.ok(declares(minus, name), `the facade loses its declaration of ${name}`);
    assert.equal(declares(plus, name), false, `no added facade line declares ${name}`);
    assert.ok(declares(core, name), `${name} is declared in the owner core`);
  }
  for (const name of ["STATE_AUTHORITY_ENTRIES", "prepareStateAuthorityWrite", "runStatePushSource"]) assert.equal(count(plus, name), 0, `no added facade line names ${name}`);
  const stateCore = added(sectionOf(text, STATE_CORE));
  for (const name of PURE) {
    assert.ok(minus.some((line) => line.startsWith(`function ${name}(`)), `the facade loses its declaration of ${name}`);
    assert.equal(declares(plus, name), false, `no added facade line declares ${name}`);
    assert.ok(stateCore.some((line) => line.startsWith(`export function ${name}(`)), `${name} is a public function declaration of lib/pipeline-state-core.mjs`);
    assert.equal(count(core.filter((line) => /^\s+[A-Za-z]+\(|ownerCallbacks|OWNER_CALLBACK_NAMES/u.test(line) && !line.includes("statePush")), name), 0, `${name} is no registered function and no port method`);
  }
  assert.equal(removed(sectionOf(text, STATE_CORE)).length, 0, "lib/pipeline-state-core.mjs only gains lines");
  assert.equal(count(plus, "new WeakMap()") + count(plus, "new WeakSet()") + count(plus, "new Map()"), 0, "the facade gains no map: it keeps no copy of a moved registry");
});

test("every removed facade line stands in the owner core or in lib/pipeline-state-core.mjs unchanged, or is changed by a named rewrite", () => {
  const text = patchText();
  const facade = sectionOf(text, FACADE);
  const bare = (line) => line.trim().replace(/^export /u, "");
  const byName = (line) => line.split("stateAuthorityPort().current()").join("stateAuthorityInvocation");
  const lower = new Set([...added(sectionOf(text, CORE)), ...added(sectionOf(text, STATE_CORE))].map(bare));
  const facadeLines = new Set(added(facade).map((line) => line.trim()));
  const rewritten = [];
  let compared = 0;
  for (const line of removed(facade)) {
    if (line.trim() === "") continue;
    compared += 1;
    if (lower.has(bare(byName(line)))) continue;
    if (CORE_REWRITES.some(([from, to]) => line.includes(from) && lower.has(bare(byName(line.split(from).join(to)))))) continue;
    if (FACADE_REWRITES.some(([from, to]) => line.includes(from) && facadeLines.has(line.split(from).join(to).trim()))) continue;
    rewritten.push(line.trim());
  }
  assert.ok(compared > 480, `the facade loses the write block, the push block and the three pure functions: ${compared} non-blank lines`);
  // Every other removed facade line: five import or re-export statements that changed their name lists, the five comment lines above the
  // accessor, and the two inspection lines that the optimisation commit passes straight to the one refresh loop.
  const statements = rewritten.filter((line) => /^(?:import|export) \{[^}]*\} from "\.\.\/lib\/(?:pipeline-state-core|session-authority-registry|session-requester-bridge|pipeline-state-authority-core)\.mjs";$/u.test(line));
  const comments = rewritten.filter((line) => line.startsWith("// "));
  const inlined = rewritten.filter((line) => /^const actual=inspectSourceOwnedSessionAuthority(?:Companion|State)Refresh\(\{boundary,producerPort:port,/u.test(line));
  assert.deepEqual([statements.length, comments.length, inlined.length, rewritten.length], [5, 5, 2, 12], `a removed facade line is neither moved, nor changed by a named rewrite, nor one of the twelve expected lines: ${JSON.stringify(rewritten.filter((line) => !statements.includes(line) && !comments.includes(line) && !inlined.includes(line)))}`);
  const core = added(sectionOf(text, CORE));
  for (const guard of WRITE_MINT_GUARD) assert.equal(core.filter((line) => line === guard).length, 1, `the owner core carries this line of the write mint once: ${guard.trim().slice(0, 80)}`);
  assert.deepEqual([count(core, "stateAuthorityWriteBrands.set("), count(core, "stateAuthorityWriteBrands.get(")], [1, 3], "the write brand map has one writer (the mint) and three readers (the record reader, the handle predicate and the push witness)");
});

test("the owner core loads lib/ or node: modules only, gains the ten public names and two port methods, and stays below 1000 lines", () => {
  const section = sectionOf(patchText(), CORE);
  const [plus, minus] = [added(section), removed(section)];
  const core = plus.join("\n");
  const specifiers = [...core.matchAll(/^import\s[^\n]*?from\s*["']([^"']+)["'];?$/gmu)].map((match) => match[1]);
  assert.ok(specifiers.length > 0);
  for (const specifier of specifiers) assert.match(specifier, /^(?:\.\/[A-Za-z0-9.-]+\.mjs|node:[a-z_/]+)$/u, `the owner core imports only lib/ or node: specifiers: ${specifier}`);
  assert.equal(core.split(/^import\b/mu).length - 1, specifiers.length, "every added import statement of the owner core is a named import that was read above");
  assert.doesNotMatch(core, /\bimport\s*\(|\brequire\s*\(|createRequire|getBuiltinModule|process\s*\.\s*binding/u, "the owner core loads no module another way");
  assert.doesNotMatch(core, /\.\.\/(?:scripts|hooks)\//u, "the owner core reaches nothing above lib/");
  assert.deepEqual(plus.filter((line) => /^export\b/u.test(line)).map((line) => /^export function ([A-Za-z]+)\(/u.exec(line)?.[1] ?? line).sort(), CORE_ADDED_EXPORTS, "every added public name is a function declaration of the closed list");
  assert.deepEqual(minus.filter((line) => /^export\b/u.test(line)), ["export function stateRepositoryDigest(repository) {"], "the one public name that leaves is the digest of the repository pair, which the facade no longer calls");
  assert.ok(plus.includes("function stateRepositoryDigest(repository) {"), "it stays as a private function");
  assert.deepEqual(plus.map((line) => /^ {6}([A-Za-z]+)\([^)]*\) \{ .* \},$/u.exec(line)?.[1]).filter(Boolean).sort(), ["mintWrite", "runPushSource"], "the owner port gains exactly mintWrite and runPushSource");
  assert.ok(plus.includes("      mintWrite(frame, entry, dir, state, expectedState, options) { return prepareStateAuthorityWrite(frame, entry, dir, state, expectedState, options); },"));
  assert.ok(plus.includes("      runPushSource(argv, repository) { return runStatePushSource(argv, repository); },"));
  assert.equal(count(plus, "try { result = stateAuthorityOwnerCallbacks.writeState(data.dir,data.state,data.expectedState,data.options); }"), 1, "the write executor calls the registered State writer");
  assert.equal(count(plus, "result=stateAuthorityOwnerCallbacks.runStateSource(operation.argv,{dir:data.repository.primaryRoot});"), 1, "the push run calls the registered command source");
  assert.equal(count(plus, '"PS-AUTHORITY-OWNER-UNREGISTERED"'), 1, "the push run refuses by type when no open registered the functions");
  assert.doesNotMatch(core, /return[^\n;]*(?:stateAuthorityOwnerCallbacks|stateAuthorityWriteBrands\b(?!\.get\())/u, "nothing returns the registered functions or the write brand map");
  assert.ok(plus.includes('const OWNER_CALLBACK_NAMES = Object.freeze(["runStateSource", "syncNextActionDocs", "writeState"]);'), "the registered functions are the closed three: the command source, the advisory projection and the State writer");
  const ends = [...section.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gmu)].map((match) => Number(match[1]) + Number(match[2] ?? 1) - 1);
  assert.ok(ends.length > 0 && Math.max(...ends) < 1000, `a hand-written source file stays below 1000 lines: the last changed line is ${Math.max(...ends)}`);
});

test("the facade reaches the moved code through the port and through named imports, and passes on every name it published", () => {
  const section = sectionOf(patchText(), FACADE);
  const [plus, minus] = [added(section), removed(section)];
  assert.deepEqual([count(plus, "stateAuthorityPort().mintWrite("), count(plus, "stateAuthorityPort().runPushSource("), count(plus, "isStateAuthorityEntry(sub)"), count(plus, "stateAuthorityEntryFor(sub)")], [1, 1, 2, 1],
    "the State writer mints through the port, the dispatcher hands a waived push to the port and reads the entry table through the two predicates");
  const imports = plus.filter((line) => /^import \{[^}]*\} from "\.\.\/lib\/pipeline-state-authority-core\.mjs";$/u.test(line));
  const passed = plus.filter((line) => /^export \{[^}]*\} from "\.\.\/lib\/pipeline-state-authority-core\.mjs";$/u.test(line));
  const before = minus.filter((line) => /^export \{[^}]*\} from "\.\.\/lib\/pipeline-state-authority-core\.mjs";$/u.test(line));
  assert.deepEqual([imports.length, passed.length, before.length], [1, 1, 1], "one named import and one named re-export of the owner core, as before");
  assert.deepEqual(namesOf(passed[0]), [...namesOf(before[0]), ...PASSED_ON].sort(), "the facade passes on the six names of slice 4 and the eight write and push functions it declared itself before");
  for (const name of PASSED_ON) assert.ok(minus.some((line) => line.startsWith(`export function ${name}(`)), `${name} was a public function of the facade`);
  assert.ok(namesOf(imports[0]).includes("openStateAuthorityOwnerPort") && !namesOf(imports[0]).some((name) => /^mint|^prepare|Brands$|^owned|^seal|^runStatePush|^statePush(?!Equal)/u.test(name)), "the facade binds the open and the helpers, never a mint, a registry, a record reader or the push source");
  assert.ok(plus.some((line) => line.includes("openStateAuthorityOwnerPort(stateAuthorityOwnerClaim.key, { runStateSource, syncNextActionDocs, writeState });")), "the open registers the command source, the advisory projection and the State writer");
  const stateCoreImport = plus.filter((line) => /^import \{[^}]*\} from "\.\.\/lib\/pipeline-state-core\.mjs";$/u.test(line));
  assert.equal(stateCoreImport.length, 1);
  for (const name of PURE) assert.ok(namesOf(stateCoreImport[0]).includes(name), `the facade binds ${name} back from lib/pipeline-state-core.mjs`);
  assert.equal(plus.filter((line) => /^export\b/u.test(line)).length, 1, "the facade gains no public name besides the longer re-export");
});

test("the observers take the owner core namespace and nothing above lib/", () => {
  const section = sectionOf(patchText(), OBSERVERS);
  assert.deepEqual(removed(section), ["import * as state from '../scripts/pipeline-state.mjs';"], "the observers no longer import the facade");
  assert.deepEqual(added(section), ["import * as state from './pipeline-state-authority-core.mjs';"], "their state namespace is the owner core");
});

test("the repair of the unbound candidate reader has its own case, and the moved route reads the candidate with defaultGitCandidate", () => {
  const text = patchText();
  const anchor = added(sectionOf(text, PUSH_ANCHOR));
  assert.ok(anchor.some((line) => line.startsWith('test("C33-TA-S5: with a catalogue present the waived push route compares the candidate it reads itself')), "the push-anchor suite gained the repair case");
  assert.ok(anchor.some((line) => line.includes('assert.notEqual(first.name, "ReferenceError"')), "the case fails on the reference error");
  assert.equal(removed(sectionOf(text, PUSH_ANCHOR)).length, 0, "the push-anchor suite only gains lines");
  assert.ok(removed(sectionOf(text, FACADE)).includes("  const candidate=gitCandidate(data.repository.primaryRoot);"), "the facade loses the call of the unbound name");
  assert.ok(added(sectionOf(text, CORE)).includes("  const candidate=defaultGitCandidate(data.repository.primaryRoot);"), "the moved input check reads the candidate with the file's candidate reader");
  assert.equal(count(added(sectionOf(text, CORE)), "gitCandidate("), 0, "the owner core does not name the unbound reader");
});

test("the boundary suite keeps every case, pins the nine port methods, R1 one lower and the new homes of the moved registries", () => {
  const section = sectionOf(patchText(), BOUNDARY);
  const [plus, minus] = [added(section), removed(section)];
  const label = (line) => /^test\("((?:N\d(?: \(source\))?|R1|[A-Za-z0-9-]+))[ "]/u.exec(line)?.[1] ?? line;
  const dropped = minus.filter((line) => line.startsWith('test("')).map(label);
  const declared = plus.filter((line) => line.startsWith('test("')).map(label);
  for (const name of dropped) assert.ok(declared.includes(name), `the case ${name} is re-titled, not removed`);
  assert.ok(plus.includes(`const OWNER_PORT_METHODS = Object.freeze(${JSON.stringify(PORT_METHODS).split(",").join(", ")});`), "the pinned port list has the nine methods");
  assert.ok(minus.includes('  "session-authority-observers.mjs", "session-authority-registry.mjs",') && plus.includes('  "session-authority-registry.mjs",'), "R1: the observers leave the list of lib files that import scripts/ or hooks/");
  for (const cell of ["stateAuthorityWriteBrands", "statePushPorts", "statePushPortBrands", "statePushOperations", "statePushExecutions", "statePushTerminals", "statePushWitnesses"]) {
    assert.ok(plus.some((line) => line.includes(`${cell}: "lib/pipeline-state-authority-core.mjs"`)), `N3 names the owner core as the one home of ${cell}`);
    assert.ok(minus.some((line) => line.includes(`${cell}: "scripts/pipeline-state.mjs"`)), `and no longer the facade: ${cell}`);
  }
  assert.ok(plus.some((line) => line.startsWith('test("the State write and the push challenge stand in the owner core')), "the source case for control slice C5 exists");
  assert.ok(plus.some((line) => line.includes('assert.equal(stateNamespace("observers"), "./pipeline-state-authority-core.mjs"')), "N4 pins the namespace of the observers");
  assert.equal(count(plus, "t.skip(") + count(plus, "{ skip:") + count(plus, "test.skip("), 0, "no case is skipped");
});

// APPLY RULE of the briefing: the patch is stacked on the candidate 33 chain and does not apply to a plain checkout. The case is
// reported as skipped, never as failed; it turns into a real assertion on the day the chain below it is applied.
test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
