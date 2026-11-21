// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w567-trust-anchor-slice3-lock-core.patch (candidate 33, trust-anchor slice 3, ADR-0108; closest accepted
// criterion AC-108, Spec unchanged). Plain node:test: no producer, no product run. It reads the patch text only, because the patch is
// stacked on the candidate 33 chain (directly on trust-anchor slice 2) and none of its code exists in a plain checkout.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w567-trust-anchor-slice3-lock-core.patch");
const LOCK = "plugins/pipeline-core/lib/pipeline-state-authority-lock-core.mjs";
const FACADE = "plugins/pipeline-core/scripts/pipeline-state.mjs";
const REGISTRY = "plugins/pipeline-core/lib/session-authority-registry.mjs";
const KERNEL = "plugins/pipeline-core/lib/guard-maintenance-window.mjs";
const THREAT = "docs/guard-maintenance-window-threat-model.md";
const CONTINUITY = "plugins/pipeline-core/lib/onboarding-continuity.mjs";
const BOUNDARY = "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs";
// The write list of the briefing: the lock core, the facade, the four companions and the one suite whose cases follow the moved code.
const ALLOWED = new Set([LOCK, FACADE, REGISTRY, KERNEL, THREAT, CONTINUITY, BOUNDARY]);
const SET = "acquiredContinuityLockObjects";
const WRITER = "rememberAcquiredContinuityLock";
// What the facade passes on: every lock name it exported before the move.
const FACADE_LOCK_EXPORTS = ["CONTINUITY_LOCK_SCHEMA_ID", "CONTINUITY_LOCK_STALE_MS", "acquireContinuityLock", "continuityLockPath", "inspectOwnedContinuityStateWriterLock"];
const LOCK_EXPORTS = ["CONTINUITY_LOCK_SCHEMA_ID", "CONTINUITY_LOCK_STALE_MS", "LEGACY_WRITER_LOCK_TOKEN", "LOCK_TOKEN_RE", "acquireContinuityLock", "continuityLockPath",
  "inspectOwnedContinuityStateWriterLock", "parseLockRecord", "replaceFdContents", "safeUnlink", "stateDirectory", "syncDirectory"];
// The members of the design (slice 3) plus the three small helpers that the cluster uses and the facade still uses (design 5, slice 3 "and the constants and small helpers").
const MOVED = ["stateDirectory", "continuityLockPath", "lockRecoveryPath", "canonicalLockRecord", "parseLockRecord", "replaceFdContents", "safeUnlink", "syncDirectory",
  "publishExclusiveRecord", "acquireRecoveryGuard", "releaseRecoveryGuard", SET, WRITER, "acquireContinuityLock", "inspectOwnedContinuityStateWriterLock",
  "CONTINUITY_LOCK_SCHEMA_ID", "CONTINUITY_LOCK_STALE_MS", "LOCK_TOKEN_RE", "LEGACY_WRITER_LOCK_TOKEN"];
// Stay in the facade (design slice 3): the release side, which imports the parser and the inspector back.
const STAYS = ["retireDeadCalibrationContinuityLock", "stateBoundContinuityReleaseWitnesses", "continuityLockReleaseWitnessMatches", "releaseContinuityLock", "assertContinuityLockOwned", "atomicWriteContinuityState"];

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

test("the patch touches only the briefed files", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});

test("the patch creates the lock core in lib/ that imports only lib/ or node: specifiers and holds the set, its one writer and its one reader", () => {
  const section = sectionOf(patchText(), LOCK);
  assert.match(section, /^new file mode /mu, "the lock core is a new file");
  assert.deepEqual(removed(section), []);
  const lock = added(section).join("\n");
  const specifiers = [...lock.matchAll(/^import\s[^\n]*?from\s*["']([^"']+)["'];?$/gmu)].map((match) => match[1]);
  assert.ok(specifiers.length > 0);
  for (const specifier of specifiers) assert.match(specifier, /^(?:\.\/[A-Za-z0-9.-]+\.mjs|node:[a-z_/]+)$/u, `the lock core imports only lib/ or node: specifiers: ${specifier}`);
  assert.equal(lock.split(/^import\b/mu).length - 1, specifiers.length, "every import statement of the lock core is a named import that was read above");
  assert.doesNotMatch(lock, /\bimport\s*\(|\brequire\s*\(|createRequire|getBuiltinModule|process\s*\.\s*binding/u, "the lock core loads no module another way");
  assert.doesNotMatch(lock, /\.\.\/(?:scripts|hooks)\//u, "the lock core reaches nothing above lib/");
  assert.match(lock, new RegExp(`^const ${SET} = new WeakSet\\(\\);$`, "mu"), "the lock set is a private binding of the lock core");
  assert.match(lock, new RegExp(`^function ${WRITER}\\(lock\\) \\{$`, "mu"), "the one writer of the set is an unexported function declaration of the lock core");
  assert.match(lock, /^export function acquireContinuityLock\(dir, token, deps = \{\}\) \{$/mu, "acquireContinuityLock is declared in the lock core");
  assert.equal(count(lock.split("\n"), `${SET}.add(`), 1, "one writer of the set");
  assert.equal(count(lock.split("\n"), `${SET}.has(`), 1, "one reader of the set");
  assert.equal(count(lock.split("\n"), SET), 3, "the set is named by its declaration, its one add and its one has");
  assert.ok(lock.indexOf(`${SET}.has(`) > lock.indexOf("export function inspectOwnedContinuityStateWriterLock("), "the one reader stands inside the inspector");
  assert.doesNotMatch(lock, new RegExp(`return[^\\n;]*${SET}`, "u"), "nothing returns the lock set");
  const exported = [...lock.matchAll(/^export (?:const|function) ([A-Za-z_]+)/gmu)].map((match) => match[1]).sort();
  assert.deepEqual(exported, LOCK_EXPORTS, "the closed export list of the lock core: neither the set nor its writer nor a recovery guard");
  assert.equal(lock.split("\n").filter((line) => /^export\b/u.test(line)).length, LOCK_EXPORTS.length, "every export line of the lock core is a const or a function declaration");
  assert.ok(lock.split("\n").length < 1000, "a hand-written source file stays below 1000 lines");
});

test("the facade no longer declares the moved names, still passes on every lock name it exported, and imports the parser and the inspector back", () => {
  const section = sectionOf(patchText(), FACADE);
  const [plus, minus] = [added(section), removed(section)];
  const lockText = added(sectionOf(patchText(), LOCK)).join("\n");
  for (const name of MOVED) {
    assert.ok(declares(minus, name), `the facade loses its declaration of ${name}`);
    assert.equal(declares(plus, name), false, `no added facade line declares ${name}`);
    assert.ok(new RegExp(`^(?:export )?(?:function|const) ${name}\\b`, "mu").test(lockText), `${name} is declared in the lock core`);
  }
  for (const name of STAYS) {
    assert.equal(declares(minus, name), false, `the facade keeps ${name}`);
    assert.equal(declares(plus, name), false, `no added facade line declares ${name}`);
  }
  for (const name of [SET, WRITER]) assert.equal(count(plus, name), 0, `no added facade line names ${name}`);
  const reexport = plus.filter((line) => /^export \{/u.test(line));
  assert.equal(reexport.length, 1, "the facade gains one re-export statement");
  assert.equal(reexport[0], `export { ${FACADE_LOCK_EXPORTS.join(", ")} } from "../lib/pipeline-state-authority-lock-core.mjs";`, "it passes on every lock name the facade exported before, among them CONTINUITY_LOCK_SCHEMA_ID");
  assert.equal(plus.filter((line) => /^export\b/u.test(line)).length, 1, "that re-export is the facade's only added export");
  assert.deepEqual(minus.filter((line) => /^export\b/u.test(line)).map((line) => /^export (?:const|function) ([A-Za-z_]+)/u.exec(line)?.[1]).sort(),
    [...FACADE_LOCK_EXPORTS].sort(), "the facade loses exactly those five export declarations");
  const imports = plus.filter((line) => /^import \{[^}]*\} from "\.\.\/lib\/pipeline-state-authority-lock-core\.mjs";$/u.test(line));
  assert.equal(imports.length, 1, "one separate named import binds the lock names the facade calls (an export-from creates no local binding)");
  const bound = imports[0].slice(imports[0].indexOf("{") + 1, imports[0].indexOf("}")).split(",").map((entry) => entry.trim()).sort();
  assert.deepEqual(bound, ["LEGACY_WRITER_LOCK_TOKEN", "LOCK_TOKEN_RE", "acquireContinuityLock", "continuityLockPath", "inspectOwnedContinuityStateWriterLock", "parseLockRecord", "replaceFdContents", "safeUnlink", "stateDirectory", "syncDirectory"]);
  assert.ok(plus.includes('import { createHash, createHmac, randomBytes } from "node:crypto";'), "randomUUID leaves the facade import: its one user moved");
  assert.ok(minus.includes('import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";'));
});

test("the moved lines stand in the lock core unchanged", () => {
  const text = patchText();
  const minus = removed(sectionOf(text, FACADE));
  const bare = (line) => line.replace(/^export /u, "");
  const lockText = added(sectionOf(text, LOCK)).map(bare).join("\n");
  // Each contiguous run of removed facade lines (blank edges trimmed) must stand in the lock core as one contiguous text, line for line,
  // in the same order, up to the `export` keyword. A set of lines would not see a reordered line or a dropped repeated one.
  const runs = [];
  let run = [];
  for (const line of sectionOf(text, FACADE).split("\n")) {
    if (line.startsWith("-") && !line.startsWith("---")) run.push(bare(line.slice(1)));
    else if (run.length > 0) { runs.push(run); run = []; }
  }
  if (run.length > 0) runs.push(run);
  const moved = runs.map((lines) => lines.join("\n").replace(/^\n+|\n+$/gu, "")).filter((block) => block !== "" && !block.startsWith("import { createHash, createHmac, randomBytes, randomUUID }"));
  assert.ok(moved.length >= 4, `the removed facade text is a handful of runs: ${moved.length}`);
  for (const block of moved) assert.ok(lockText.includes(block), `a removed facade run is not in the lock core as one contiguous text, in order: ${block.slice(0, 120)}`);
  const nonBlank = (lines) => lines.filter((line) => line.trim() !== "").length;
  assert.equal(nonBlank(moved.flatMap((block) => block.split("\n"))), nonBlank(minus) - 1, "every removed facade line but the crypto import was compared");
});

test("no other non-test file names the one writer of the lock set", () => {
  for (const part of sections(patchText())) {
    if (fileOf(part) === LOCK || fileOf(part) === BOUNDARY) continue; // the boundary suite names it to pin exactly this rule
    assert.equal(count(added(part), WRITER) + count(added(part), SET), 0, `an added line of ${fileOf(part)} names the lock set or its writer`);
  }
});

test("the boundary suite keeps every case and re-points the home of the lock set", () => {
  const section = sectionOf(patchText(), BOUNDARY);
  const [plus, minus] = [added(section), removed(section)];
  const label = (line) => /^test\("((?:N\d(?: \(source\))?|R1|[A-Za-z0-9-]+))[ "]/u.exec(line)?.[1] ?? line;
  const dropped = minus.filter((line) => line.startsWith('test("')).map(label);
  const declared = plus.filter((line) => line.startsWith('test("')).map(label);
  for (const name of dropped) assert.ok(declared.includes(name), `the case ${name} is removed, not re-titled`);
  assert.ok(plus.some((line) => line.includes(`${SET}: "lib/pipeline-state-authority-lock-core.mjs"`)), "N3 names the lock core as the one home of the lock set");
  assert.ok(minus.some((line) => line.includes(`${SET}: "scripts/pipeline-state.mjs"`)), "and no longer the facade");
  assert.ok(plus.some((line) => line.startsWith('test("the writer-lock cluster stands in the lock core')), "the source case for control slice C3 exists");
  assert.ok(plus.some((line) => line.startsWith('test("the lock core is the one home of the lock set at run time')), "the run-time case exists");
  assert.equal(count(plus, "t.skip(") + count(plus, "{ skip:") + count(plus, "test.skip("), 0, "no case is skipped");
});

test("the lock core joins the kernel list, the threat model, the participant row and the second hand-kept source list", () => {
  const text = patchText();
  assert.ok(added(sectionOf(text, KERNEL)).some((line) => line.trim() === `"${LOCK}",`), "no kernel-list entry for the lock core");
  assert.deepEqual(removed(sectionOf(text, KERNEL)), [], "no kernel-list entry is removed");
  assert.ok(added(sectionOf(text, THREAT)).some((line) => line.includes("`lib/pipeline-state-authority-lock-core.mjs`")), "no threat-model line for the lock core");
  assert.deepEqual(removed(sectionOf(text, THREAT)), [], "no threat-model line is removed");
  const registry = sectionOf(text, REGISTRY);
  const rows = added(registry).filter((line) => line.includes("['state-push-challenge',"));
  const before = removed(registry).filter((line) => line.includes("['state-push-challenge',"));
  assert.deepEqual([rows.length, before.length, added(registry).length, removed(registry).length], [1, 1, 1, 1], "the registry changes in that one line only");
  assert.equal(rows[0].slice(0, rows[0].lastIndexOf("[")), before[0].slice(0, before[0].lastIndexOf("[")), "producer id, kinds and namespace ids are untouched: a catalogue rebind, not a fresh registry");
  assert.equal(rows[0].replace("'lib/pipeline-state-authority-lock-core.mjs',", ""), before[0], "the row gains the lock core and loses nothing");
  const [plus, minus] = [added(sectionOf(text, CONTINUITY)), removed(sectionOf(text, CONTINUITY))];
  assert.deepEqual([plus.length, minus.length], [1, 1], "one hand-kept source list changes, in one line");
  assert.equal(plus[0].replace(",'pipeline-state-authority-lock-core.mjs'", ""), minus[0], "it gains the lock core and nothing else changes");
});

// APPLY RULE of the briefing: the patch is stacked on the candidate 33 chain and does not apply to a plain checkout. The case is
// reported as skipped, never as failed; it turns into a real assertion on the day the chain below it is applied.
test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
