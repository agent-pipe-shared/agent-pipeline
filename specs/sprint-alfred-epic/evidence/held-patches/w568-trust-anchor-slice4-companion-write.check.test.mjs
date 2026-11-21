// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w568-trust-anchor-slice4-companion-write.patch (candidate 33, trust-anchor slice 4, ADR-0108; closest accepted
// criterion AC-108, Spec unchanged). Plain node:test: no producer, no product run. It reads the patch text only, because the patch is
// stacked on the candidate 33 chain (directly on trust-anchor slice 3) and none of its code exists in a plain checkout.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w568-trust-anchor-slice4-companion-write.patch");
const CORE = "plugins/pipeline-core/lib/pipeline-state-authority-core.mjs";
const FACADE = "plugins/pipeline-core/scripts/pipeline-state.mjs";
const BOUNDARY = "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs";
const CONTINUITY = "plugins/pipeline-core/lib/onboarding-continuity.mjs";
// The clone list of the briefing: the owner core, the facade, the one suite whose cases follow the moved code, and the hand-kept source list.
const ALLOWED = [CORE, FACADE, BOUNDARY, CONTINUITY];
// The members of the design (slice 4): the brand map, the four entry sets, the image reader, the record reader, the five companion
// functions the registry and the continuity owner call, the seal and the five stateless helpers.
const MOVED = ["stateCompanionBrands", "STATE_DIRECT_WITHOUT_OWNING_CONTEXT", "STATE_COMPANION_ENTRIES", "STATE_COMPANION_RESULT_SELECTED_ONLY", "STATE_COMPANION_SUPPORTED",
  "stateCompanionImage", "ownedStateCompanion", "isOwnedStateAuthorityCompanionWriteHandle", "getOwnedStateAuthorityCompanionContextHandle", "observeStateAuthorityCompanionWrite", "sealStateCompanion",
  "executeStateAuthorityCompanionWrite", "observeStateAuthorityCompanionWriteTerminal", "stateAuthorityFailure", "stateRepositoryDigest", "refuseWhileStateOperationInFlight", "stateCataloguePresent", "statePushEqual"];
// Private to the owner core after the move: no added facade line names them.
const PRIVATE = ["stateCompanionBrands", "STATE_DIRECT_WITHOUT_OWNING_CONTEXT", "STATE_COMPANION_ENTRIES", "STATE_COMPANION_RESULT_SELECTED_ONLY", "STATE_COMPANION_SUPPORTED", "ownedStateCompanion", "sealStateCompanion"];
// Stay in the facade (design slice 4): the two effect planners, the discard binding check, the three bootstrap verifiers, the prompt and the two wrappers.
const STAYS = ["prepareStateCompanion", "executeValidatedStateCompanion", "retainOwnedLiveDiscardBinding", "sealSourceBootstrapPrivatePublication", "sealSourceBootstrapJournalRetirement",
  "sealSourceBootstrapRepairJournalRetirement", "confirmStateCompanionApproval", "materializeArchitectureDesign", "publishRuntimeNextAction"];
const PORT_METHODS = ["bindCalibrationWitness", "current", "dropCalibrationWitness", "install", "mintCompanion", "ownedCompanion", "sealCompanion"];
// The public names the owner core gains (its calibration inspector stands unchanged; the open changes its signature and is counted here).
const CORE_ADDED_EXPORTS = ["executeStateAuthorityCompanionWrite", "getOwnedStateAuthorityCompanionContextHandle", "isOwnedStateAuthorityCompanionWriteHandle", "isStateCompanionEntry",
  "isStateCompanionResultSelectedOnlyEntry", "isStateDirectWithoutOwningContextEntry", "observeStateAuthorityCompanionWrite", "observeStateAuthorityCompanionWriteTerminal", "openStateAuthorityOwnerPort",
  "refuseWhileStateOperationInFlight", "stateAuthorityFailure", "stateCataloguePresent", "stateCompanionImage", "statePushEqual", "stateRepositoryDigest"];
// How a removed facade line may reappear. In the owner core: unchanged up to the `export` keyword and up to the cell, which the core
// reads by name where the facade read it through the port; or, in the one mint that the optimisation commit folded the two mints into,
// with the record's argv and its two validated fields read from the plan, and the validated mint's two tail lines in the source
// mint's spelling. In the facade: unchanged (a line that only changed its place) or with a moved name replaced by its port method or
// predicate. The guard lines of both mints are not among the rewrites: they stand in the owner core unchanged.
const CORE_REWRITES = [["argv:Object.freeze([...argv])", "argv:plan.argv && Object.freeze([...plan.argv])"],
  ["terminal:null};", "terminal:null,publishValidated:plan.publishValidated,validatedState:plan.validatedState};"],
  ["uniquePaths.map(", "sourceEffects.map("], ["handle=Object.freeze", "handle = Object.freeze"]];
const FACADE_REWRITES = [["sealStateCompanion(", "stateAuthorityPort().sealCompanion("], ["ownedStateCompanion(", "stateAuthorityPort().ownedCompanion("], ["STATE_COMPANION_ENTRIES.has(", "isStateCompanionEntry("],
  ["STATE_DIRECT_WITHOUT_OWNING_CONTEXT.has(", "isStateDirectWithoutOwningContextEntry("], ["STATE_COMPANION_RESULT_SELECTED_ONLY.has(", "isStateCompanionResultSelectedOnlyEntry("]];
// Every other removed facade line, in full: the import and re-export that grew, three comment lines and the open of the accessor, the
// two dispatcher lines of the carried item, the de-duplication line that is now the validated planner's return statement, and the
// three lines of the validated mint's record that the one mint writes in the source mint's form (the last three entries).
const REWRITTEN = [
  "  const data={frame,repository:frame.repository,entry:frame.sub,contextHandle:frame.approvalContextHandle,effects,",
  "    projectionRootSha256,materialization:null,seals:new Map(),attempted:false,terminal:null,publishValidated,validatedState:nextState};",
  "  stateCompanionBrands.set(handle,data);frame.companion=data;",
  'import { openStateAuthorityOwnerPort } from "../lib/pipeline-state-authority-core.mjs";',
  'export { inspectValidatedCalibrationSourceWitness } from "../lib/pipeline-state-authority-core.mjs";',
  "// ADR-0108 (candidate 33, trust-anchor slice 2): the invocation cell and the calibration witness live in",
  "// lib/pipeline-state-authority-core.mjs, and this file reaches both through that module's owner port alone. The port is opened with the",
  "// of the four port methods. After a refused claim this file reaches no owner state: the call refuses with that refusal as its cause.",
  "  if (stateAuthorityOwnerClaim.key !== null) return openStateAuthorityOwnerPort(stateAuthorityOwnerClaim.key);",
  "  const previous = stateAuthorityPort().current();",
  "    stateAuthorityPort().install(previous);",
  '  const uniquePaths=[...new Map(paths.map(effect=>[effect.scope+"/"+effect.path,effect])).values()];',
];

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;
const sections = (text) => text.split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const fileOf = (part) => /^diff --git a\/(\S+) b\/\S+$/mu.exec(part.split("\n")[0])?.[1] ?? "";
const sectionOf = (text, file) => sections(text).find((part) => fileOf(part) === file) ?? "";
const added = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
const removed = (part) => part.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).map((line) => line.slice(1));
const count = (lines, needle) => lines.reduce((sum, line) => sum + line.split(needle).length - 1, 0);
const declares = (lines, name) => lines.some((line) => new RegExp(`^(?:export )?(?:function|const|let|var) ${name}\\b`, "u").test(line));

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(readFileSync(PATCH).length > 0);
});

test("the patch touches the four briefed files and no other", () => {
  const files = [...new Set([...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]))].sort();
  assert.deepEqual(files, [...ALLOWED].sort());
  assert.doesNotMatch(patchText(), /^new file mode |^deleted file mode /mu, "no file is created or deleted: no new lib file joins the kernel");
});

test("the facade no longer declares the moved names, the owner core declares each, and the planners, the verifiers, the prompt and the wrappers stay", () => {
  const text = patchText();
  const [plus, minus] = [added(sectionOf(text, FACADE)), removed(sectionOf(text, FACADE))];
  const core = added(sectionOf(text, CORE));
  for (const name of MOVED) {
    assert.ok(declares(minus, name), `the facade loses its declaration of ${name}`);
    assert.equal(declares(plus, name), false, `no added facade line declares ${name}`);
    assert.ok(declares(core, name), `${name} is declared in the owner core`);
  }
  for (const name of PRIVATE) assert.equal(count(plus, name), 0, `no added facade line names ${name}`);
  for (const name of STAYS) assert.ok(!declares(minus, name) || declares(plus, name), `the facade keeps ${name}`);
  assert.equal(count(plus, "new WeakMap()") + count(plus, "new WeakSet()") + count(plus, "new Map()"), 0, "the facade gains no map: it keeps no copy of the companion brand map");
});

test("every removed facade line stands in the owner core unchanged or is changed by a named rewrite", () => {
  const text = patchText();
  const facade = sectionOf(text, FACADE);
  const bare = (line) => line.replace(/^export /u, "");
  const byName = (line) => line.split("stateAuthorityPort().current()").join("stateAuthorityInvocation");
  const coreLines = new Set(added(sectionOf(text, CORE)).map(bare));
  const facadeLines = new Set(added(facade));
  const rewritten = [];
  let compared = 0;
  for (const line of removed(facade)) {
    if (line.trim() === "") continue;
    compared += 1;
    if (coreLines.has(bare(byName(line))) || facadeLines.has(line)) continue;
    if (CORE_REWRITES.some(([from, to]) => line.includes(from) && coreLines.has(bare(byName(line.split(from).join(to)))))) continue;
    if (FACADE_REWRITES.some(([from, to]) => line.includes(from) && facadeLines.has(line.split(from).join(to)))) continue;
    rewritten.push(line);
  }
  assert.ok(compared > 200, `the facade loses the companion block: ${compared} non-blank lines`);
  assert.deepEqual(rewritten.sort(), [...REWRITTEN].sort(), "a removed facade line is neither in the owner core, nor changed by a named rewrite, nor one of the twelve listed lines");
  // The guards of both mints, line for line as the facade had them (the cell is read by name), and one writer of the brand map.
  const core = added(sectionOf(text, CORE));
  for (const guard of ['  if (!STATE_COMPANION_SUPPORTED.has(frame.sub) || !frame.sourceDefaults) {', '  if (!contextHandle || !isOwnedOnboardingContinuityCompanionContextHandle(contextHandle,{repository:frame.repository,entry:frame.sub})) {',
    '  if(frame !== stateAuthorityInvocation || frame.sub !== "approve-plan" || !frame.validatingCompanion || !frame.boundary', "    || !frame.sourceDefaults || realpathSync(dir)!==frame.repository.primaryRoot",
    '    || !isOwnedOnboardingContinuityCompanionContextHandle(frame.approvalContextHandle,{repository:frame.repository,entry:frame.sub})) stateAuthorityFailure("SDC-AUTHORITY-UNAVAILABLE","companion-validated-approval-context");']) {
    assert.equal(core.filter((line) => line === guard).length, 1, `the owner core carries this guard line once: ${guard.trim().slice(0, 80)}`);
  }
  assert.deepEqual([count(core, "stateCompanionBrands.set("), count(core, "stateCompanionBrands.get(")], [1, 2], "the brand map has one writer (the mint) and two readers (the record reader and the handle predicate)");
});

test("the owner core loads lib/ or node: modules only, gains exactly the briefed public names and three port methods, and stays below 1000 lines", () => {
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
  assert.deepEqual(minus.filter((line) => /^export\b/u.test(line)), ["export function openStateAuthorityOwnerPort(key) {"], "the one public name that changes is the open, which now takes the callbacks");
  assert.ok(plus.includes("export function openStateAuthorityOwnerPort(key, callbacks) {"));
  const methods = plus.map((line) => /^\s+([A-Za-z]+)\([^)]*\) \{ .* \},$/u.exec(line)?.[1]).filter(Boolean).sort();
  assert.deepEqual(methods, PORT_METHODS, "the owner port has the seven methods: four of slice 2 and mintCompanion, ownedCompanion, sealCompanion");
  assert.ok(plus.includes("const stateCompanionBrands = new WeakMap();"), "the companion brand map is a private binding of the owner core");
  assert.doesNotMatch(core, /return[^\n;]*stateCompanionBrands/u, "nothing returns the companion brand map");
  assert.ok(count(plus, "({...effect,preimage:stateCompanionImage(frame.repository,effect).image,postimage:null})") >= 1, "the mint reads each preimage itself, after the planner's own fields");
  for (const reason of ["companion-entry-effect-closure-not-adopted", "companion-owning-lifecycle-context-required", "companion-validated-approval-context", "companion-duplicate-source-effects", "companion-unscoped-or-repeated-publication"]) {
    assert.equal(count(plus, `"${reason}"`), 1, `the owner core refuses with ${reason} in one place`);
  }
  for (const code of ["PS-AUTHORITY-OWNER-INVALID", "PS-AUTHORITY-OWNER-FOREIGN", "PS-AUTHORITY-OWNER-CONFLICT"]) assert.equal(count(plus, `"${code}"`), 1, `the open refuses with ${code}`);
  const ends = [...section.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gmu)].map((match) => Number(match[1]) + Number(match[2] ?? 1) - 1);
  assert.ok(ends.length > 0 && Math.max(...ends) < 1000, `a hand-written source file stays below 1000 lines: the last changed line is ${Math.max(...ends)}`);
});

test("the facade reaches the moved code through the port and through named imports, and passes on the five companion functions", () => {
  const plus = added(sectionOf(patchText(), FACADE));
  assert.deepEqual([count(plus, "stateAuthorityPort().mintCompanion("), count(plus, "stateAuthorityPort().ownedCompanion("), count(plus, "stateAuthorityPort().sealCompanion(")], [2, 1, 9],
    "the two planners mint, the afk-project adapter reads its own record, and the nine publication sites seal");
  assert.equal(count(plus, ",effects:()=>plan"), 2, "each mint receives its planner as a function, so the guards of the mint run before the planning");
  const imports = plus.filter((line) => /^import \{[^}]*\} from "\.\.\/lib\/pipeline-state-authority-core\.mjs";$/u.test(line));
  const passed = plus.filter((line) => /^export \{[^}]*\} from "\.\.\/lib\/pipeline-state-authority-core\.mjs";$/u.test(line));
  assert.deepEqual([imports.length, passed.length], [1, 1], "one named import and one named re-export of the owner core");
  const names = (line) => line.slice(line.indexOf("{") + 1, line.indexOf("}")).split(",").map((entry) => entry.trim()).sort();
  assert.deepEqual(names(passed[0]), ["executeStateAuthorityCompanionWrite", "getOwnedStateAuthorityCompanionContextHandle", "inspectValidatedCalibrationSourceWitness", "isOwnedStateAuthorityCompanionWriteHandle",
    "observeStateAuthorityCompanionWrite", "observeStateAuthorityCompanionWriteTerminal"], "the facade passes on every companion function it published before, and the calibration inspector");
  assert.ok(names(imports[0]).includes("openStateAuthorityOwnerPort") && !names(imports[0]).some((name) => /^mint|Brands$|^owned|^seal/u.test(name)), "the facade binds the open and the helpers, never a mint, the map, the record reader or the seal");
  assert.ok(plus.some((line) => line.includes("openStateAuthorityOwnerPort(stateAuthorityOwnerClaim.key, { runStateSource, syncNextActionDocs });")), "the open registers the command source and the advisory projection");
});

test("carried from control slice C2: the dispatcher reads the cell inside its try and puts a frame back only when that read answered", () => {
  const [plus, minus] = [added(sectionOf(patchText(), FACADE)), removed(sectionOf(patchText(), FACADE))];
  assert.ok(minus.includes("  const previous = stateAuthorityPort().current();") && minus.includes("    stateAuthorityPort().install(previous);"));
  assert.ok(plus.includes("  let previous;") && plus.includes("    previous = stateAuthorityPort().current();") && plus.includes("    if (previous !== undefined) stateAuthorityPort().install(previous);"));
  assert.equal(count(plus, "PS-AUTHORITY-OWNER-UNREGISTERED") + count(minus, "PS-AUTHORITY-OWNER-UNREGISTERED"), 0, "the refusal itself is untouched: same code, same cause");
});

test("carried from control slice C3: the first hand-kept source list of the continuity owner gains the lock core, in one line", () => {
  const [plus, minus] = [added(sectionOf(patchText(), CONTINUITY)), removed(sectionOf(patchText(), CONTINUITY))];
  assert.deepEqual([plus.length, minus.length], [1, 1], "one hand-kept source list changes, in one line");
  assert.equal(plus[0].replace(",'pipeline-state-authority-lock-core.mjs'", ""), minus[0], "it gains the lock core and nothing else changes");
  assert.ok(minus[0].includes("'session-requester-bridge.mjs'") && !minus[0].includes("'pipeline-state-authority-lock-core.mjs'"), "it is the list of the controlled AFK exercise, which did not name the lock core");
});

test("the boundary suite keeps every case, pins the seven port methods and follows the companion map to its new home", () => {
  const section = sectionOf(patchText(), BOUNDARY);
  const [plus, minus] = [added(section), removed(section)];
  const label = (line) => /^test\("((?:N\d(?: \(source\))?|R1|[A-Za-z0-9-]+))[ "]/u.exec(line)?.[1] ?? line;
  const dropped = minus.filter((line) => line.startsWith('test("')).map(label);
  const declared = plus.filter((line) => line.startsWith('test("')).map(label);
  for (const name of dropped) assert.ok(declared.includes(name), `the case ${name} is removed, not re-titled`);
  assert.ok(plus.includes(`const OWNER_PORT_METHODS = Object.freeze(${JSON.stringify(PORT_METHODS).split(",").join(", ")});`), "the pinned port list has the seven methods");
  assert.ok(plus.some((line) => line.includes('stateCompanionBrands: "lib/pipeline-state-authority-core.mjs"')), "N3 names the owner core as the one home of the companion brand map");
  assert.ok(minus.some((line) => line.includes('stateCompanionBrands: "scripts/pipeline-state.mjs"')), "and no longer the facade");
  for (const title of ['test("the companion write stands in the owner core', 'test("after a refused claim every State route', 'test("both hand-kept source lists of the continuity owner']) {
    assert.ok(plus.some((line) => line.startsWith(title)), `the case exists: ${title}`);
  }
  assert.equal(count(plus, "t.skip(") + count(plus, "{ skip:") + count(plus, "test.skip("), 0, "no case is skipped");
});

// APPLY RULE of the briefing: the patch is stacked on the candidate 33 chain and does not apply to a plain checkout. The case is
// reported as skipped, never as failed; it turns into a real assertion on the day the chain below it is applied.
test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
