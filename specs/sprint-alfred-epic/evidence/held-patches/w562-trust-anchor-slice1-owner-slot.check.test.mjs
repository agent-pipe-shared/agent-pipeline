// SPDX-License-Identifier: SUL-1.0
// Check for the held patch w562-trust-anchor-slice1-owner-slot.patch (candidate 33, trust-anchor slice 1, ADR-0108; closest accepted
// criterion AC-108, Spec unchanged). Plain node:test: no producer, no product run. It reads the patch text only, because the patch is
// stacked on the candidate 33 chain and none of its code exists in a plain checkout.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

const HERE = import.meta.dirname;
const ROOT = join(HERE, "..", "..", "..", "..");
const PATCH = join(HERE, "w562-trust-anchor-slice1-owner-slot.patch");
const SLOT = "plugins/pipeline-core/lib/pipeline-state-authority-owner-slot.mjs";
const FACADE = "plugins/pipeline-core/scripts/pipeline-state.mjs";
const CONTINUITY = "plugins/pipeline-core/lib/onboarding-continuity.mjs";
const ADR = "docs/adr/0108-state-authority-write-seam-between-facade-and-cores.md";
// The write list of the briefing. No test was re-pointed under the tests-follow-the-new-structure rule, so the list has no addition.
const ALLOWED = new Set([
  SLOT,
  FACADE,
  CONTINUITY,
  "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs",
  ADR,
  "docs/adr/README.md",
  "plugins/pipeline-core/lib/session-authority-registry.mjs",
  "plugins/pipeline-core/lib/guard-maintenance-window.mjs",
  "docs/guard-maintenance-window-threat-model.md",
  "plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs",
]);

const patchText = () => readFileSync(PATCH, "utf8");
const applies = () => spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8" }).status === 0;
const sections = (text) => text.split(/^(?=diff --git )/mu).filter((part) => part.startsWith("diff --git "));
const fileOf = (part) => /^diff --git a\/(\S+) b\/\S+$/mu.exec(part.split("\n")[0])?.[1] ?? "";
const sectionOf = (text, file) => sections(text).find((part) => fileOf(part) === file) ?? "";
const added = (part) => part.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
const removed = (part) => part.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).map((line) => line.slice(1));

test("the patch exists and is non-empty", () => {
  assert.ok(existsSync(PATCH));
  assert.ok(readFileSync(PATCH).length > 0);
});

test("the patch touches only the briefed files", () => {
  const files = [...patchText().matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(files.length > 0);
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in the patch: ${file}`);
});

test("the patch creates the owner slot as a leaf with exactly three exported functions", () => {
  const section = sectionOf(patchText(), SLOT);
  assert.match(section, /^new file mode /mu, "the slot is a new file");
  assert.deepEqual(removed(section), []);
  const slot = added(section).join("\n");
  // `import.meta.url` is the slot's own address, not an import; every other use of the word is one.
  assert.doesNotMatch(slot, /\bimport\b(?!\s*\.\s*meta\b)/u, "the slot has no import statement and no dynamic import");
  assert.doesNotMatch(slot, /\brequire\s*\(|createRequire|getBuiltinModule|process\s*\.\s*binding/u, "the slot loads no module another way");
  const exportLines = slot.split("\n").filter((line) => /\bexport\b/u.test(line));
  assert.deepEqual(exportLines.map((line) => /^export function ([A-Za-z]+)\(/u.exec(line)?.[1] ?? line).sort(),
    ["claimStateAuthorityOwner", "isStateAuthorityOwnerKey", "runSanctionedPipelineState"], "the slot exports exactly three function declarations (no re-export, no constant, no class)");
  for (const code of ["PS-AUTHORITY-OWNER-INVALID", "PS-AUTHORITY-OWNER-FOREIGN", "PS-AUTHORITY-OWNER-CONFLICT", "PS-AUTHORITY-OWNER-UNREGISTERED"]) assert.ok(slot.includes(`"${code}"`), `the slot names ${code}`);
  assert.ok(slot.includes('"StateAuthorityOwnerError"'), "the refusals are named StateAuthorityOwnerError");
  assert.ok(slot.includes('new URL("../scripts/pipeline-state.mjs", import.meta.url)'), "the facade's address comes from the slot's own address and the relative path");
  assert.match(slot, /Error\.captureStackTrace\(\w+, \w+\)/u);
  assert.match(slot, /\}\s*finally\s*\{/u, "the two Error properties are put back in a finally block");
});

test("the claim has exactly one call outside tests, and it is the facade's one added statement", () => {
  const text = patchText();
  const callers = sections(text)
    .filter((part) => fileOf(part).endsWith(".mjs") && !fileOf(part).includes(".test.") && fileOf(part) !== SLOT)
    .flatMap((part) => added(part).filter((line) => line.includes("claimStateAuthorityOwner(")).map(() => fileOf(part)));
  assert.deepEqual(callers, [FACADE]);
  const facade = sectionOf(text, FACADE);
  assert.deepEqual(removed(facade), [], "no line of the facade is removed or changed: the slice only adds the claim");
  const lines = added(facade);
  assert.ok(lines.length <= 8, `the facade gains ${lines.length} lines`);
  assert.ok(lines.includes('import { claimStateAuthorityOwner } from "../lib/pipeline-state-authority-owner-slot.mjs";'));
  assert.equal(lines.filter((line) => /^(?:const|let|var|if|for|while|function|export|class)\b/u.test(line)).length, 1, "one added top-level statement besides the import");
  const statement = lines.join("\n");
  assert.match(statement, /^const \w+ = \(\(\) => \{\n\s+try \{ return [^\n]*claimStateAuthorityOwner\(\{ run \}\)[^\n]*\}\n\s+catch \(error\) \{ return [^\n]*\}\n\}\)\(\);$/mu,
    "the claim is one const statement whose try/catch remembers a refusal and never throws at load");
});

test("run leaves the facade import of lib/onboarding-continuity.mjs, and its three call sites and both source lists use the slot", () => {
  const section = sectionOf(patchText(), CONTINUITY);
  const [plus, minus] = [added(section), removed(section)];
  assert.equal(minus.filter((line) => line.includes("run as runSanctionedCompanionState")).length, 1);
  assert.equal(plus.filter((line) => /\brun as\b/u.test(line)).length, 0, "no added line binds the facade's run");
  assert.ok(plus.includes('import { runSanctionedPipelineState } from "./pipeline-state-authority-owner-slot.mjs";'));
  assert.equal(minus.filter((line) => line.includes("runSanctionedCompanionState(argv,")).length, 3);
  assert.equal(plus.filter((line) => line.includes("runSanctionedPipelineState(argv,")).length, 3);
  // Same arguments: each changed call line differs from the line it replaces by the function name alone.
  assert.deepEqual(plus.filter((line) => line.includes("runSanctionedPipelineState(argv,")).map((line) => line.replace("runSanctionedPipelineState(", "runSanctionedCompanionState(")),
    minus.filter((line) => line.includes("runSanctionedCompanionState(argv,")));
  assert.equal(plus.filter((line) => line.includes("'pipeline-state-authority-owner-slot.mjs'")).length, 2, "both hand-kept source lists gain the slot");
  assert.equal(plus.filter((line) => line.includes("'../scripts/pipeline-state.mjs'")).length, 2, "both lists keep the facade");
  for (const line of plus) assert.doesNotMatch(line, /(?:from\s+|import\s*\(\s*)["']\.\.\/(?:scripts|hooks)\/(?!pipeline-state\.mjs)/u, `a new upward import: ${line.trim()}`);
});

test("ADR-0108 is filed as accepted with its index row", () => {
  const text = patchText();
  const adr = sectionOf(text, ADR);
  assert.match(adr, /^new file mode /mu);
  const body = added(adr).join("\n");
  assert.match(body, /^# ADR-0108: State-authority write seam between facade and cores$/mu);
  assert.match(body, /^\*\*Status:\*\* accepted \(2026-11-20,[^\n]*\bD-B\b/mu, "accepted, dated 2026-11-20, PO decision D-B named");
  assert.match(body, /AC-108/u);
  assert.equal(added(sectionOf(text, "docs/adr/README.md")).filter((line) => line.startsWith("| [0108](0108-state-authority-write-seam-between-facade-and-cores.md) |") && /\| accepted \| 2026-11-20 \|$/u.test(line)).length, 1);
});

test("the slot joins the kernel list, the threat model and the participant row together with the three earlier cores", () => {
  const text = patchText();
  assert.ok(added(sectionOf(text, "plugins/pipeline-core/lib/guard-maintenance-window.mjs")).some((line) => line.trim() === `"${SLOT}",`), "no kernel-list entry for the slot");
  assert.deepEqual(removed(sectionOf(text, "plugins/pipeline-core/lib/guard-maintenance-window.mjs")), [], "no kernel-list entry is removed");
  assert.ok(added(sectionOf(text, "docs/guard-maintenance-window-threat-model.md")).some((line) => line.includes("`lib/pipeline-state-authority-owner-slot.mjs`")), "no threat-model line for the slot");
  const registry = sectionOf(text, "plugins/pipeline-core/lib/session-authority-registry.mjs");
  const rows = added(registry).filter((line) => line.includes("['state-push-challenge',"));
  assert.equal(rows.length, 1);
  for (const source of ["scripts/pipeline-state.mjs", "lib/pipeline-state-authority-owner-slot.mjs", "lib/pipeline-state-core.mjs", "lib/pipeline-state-accepted-contract-core.mjs", "lib/pipeline-state-plan-approval-core.mjs"]) {
    assert.ok(rows[0].includes(`'${source}'`), `the state-push-challenge row does not name ${source}`);
  }
  // A catalogue rebind, not a fresh registry: producer id, kinds and namespace ids of the row are untouched, only the source list grows.
  const before = removed(registry).filter((line) => line.includes("['state-push-challenge',"));
  assert.equal(before.length, 1);
  assert.equal(rows[0].slice(0, rows[0].lastIndexOf("[")), before[0].slice(0, before[0].lastIndexOf("[")));
  assert.equal(added(registry).length, 1, "the registry changes in that one line only");
});

test("the negative cases N1 to N6 and the single-call-site case stand in the registered boundary suite", () => {
  const lines = added(sectionOf(patchText(), "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs"));
  for (const name of ["N1 ", "N2 ", "N2 (source) ", "N3 ", "N4 ", "N5 ", "N6 ", "the state-authority owner claim has exactly one non-test call site, in the facade"]) {
    assert.ok(lines.some((line) => line.startsWith(`test("${name}`)), `no case named ${name.trim()}`);
  }
  assert.deepEqual(removed(sectionOf(patchText(), "plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs")), [], "no existing case of the suite is changed or removed");
});

// APPLY RULE of the briefing: the patch is stacked on the candidate 33 chain and does not apply to a plain checkout. The case is
// reported as skipped, never as failed; it turns into a real assertion on the day the chain below it is applied.
test("the patch applies to the repository root", (t) => {
  if (!applies()) { t.skip("the repository HEAD does not take this patch cleanly (it is stacked on the candidate 33 chain)"); return; }
  assert.ok(applies());
});
