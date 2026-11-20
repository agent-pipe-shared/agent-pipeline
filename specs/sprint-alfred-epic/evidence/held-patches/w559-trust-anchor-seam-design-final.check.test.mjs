// Check of the design document delivered by dispatch C33-TA-DESIGN2 (candidate 33).
// It reads specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md from the tree it stands in and
// proves the document's shape. It runs no product code and applies no patch: the document is a new file
// written directly into the repository (no held patch belongs to this slice).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const DOC_RELATIVE = "specs/sprint-alfred-epic/plans/c33/trust-anchor-seam-design.md";
const DOC = join(ROOT, ...DOC_RELATIVE.split("/"));
const read = () => readFileSync(DOC, "utf8");

/** Text from the heading that matches `start` up to the next heading of the same or a higher level. */
function block(text, start, levelHashes) {
  const match = start.exec(text);
  if (!match) return null;
  const rest = text.slice(match.index + match[0].length);
  const next = new RegExp(`^#{1,${levelHashes}} `, "mu").exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

test("D1 the document exists, is substantial and states its criterion binding", () => {
  assert.equal(existsSync(DOC), true, `${DOC_RELATIVE} is missing`);
  const text = read();
  assert.ok(text.length > 20_000, `the document is only ${text.length} characters`);
  assert.match(text, /AC-108/u);
  assert.match(text, /PRD and the Spec are unchanged/u);
});

test("D2 the seven numbered sections stand in order, each exactly once", () => {
  const text = read();
  const headings = [
    /^## 1\. Inventory/mu, /^## 2\. Trust properties/mu, /^## 3\. The seam/mu, /^## 4\. Invariant by invariant/mu,
    /^## 5\. The ordered slice list/mu, /^## 6\. Draft text of the ADR/mu, /^## 7\. Risks/mu,
  ];
  let previous = -1;
  for (const heading of headings) {
    const all = text.match(new RegExp(heading.source, "gmu")) ?? [];
    assert.equal(all.length, 1, `${heading} occurs ${all.length} times`);
    const index = text.search(heading);
    assert.ok(index > previous, `${heading} is out of order`);
    previous = index;
  }
});

test("D3 the inventory names every piece of owner state found in the facade", () => {
  const inventory = block(read(), /^## 1\. Inventory.*$/mu, 2);
  assert.ok(inventory, "section 1 is missing");
  for (const cell of [
    "stateAuthorityInvocation", "stateAuthorityWriteBrands", "validatedCalibrationSourceWitnesses",
    "stateOwnedCompanionFailureFrames", "statePushPorts", "statePushPortBrands", "statePushOperations",
    "statePushExecutions", "statePushTerminals", "statePushWitnesses", "stateCompanionBrands",
    "acquiredContinuityLockObjects", "stateBoundContinuityReleaseWitnesses",
  ]) assert.ok(inventory.includes(`\`${cell}\``), `section 1 does not name ${cell}`);
  for (const file of [
    "session-authority-registry.mjs", "session-authority-observers.mjs", "onboarding-continuity.mjs",
    "calibration-verify-commit-transition.mjs", "native-goldfish-host-state.mjs",
  ]) assert.ok(inventory.includes(file), `section 1 does not name the importer ${file}`);
});

test("D4 section 2 numbers the trust properties and section 4 answers each of them", () => {
  const text = read();
  const properties = block(text, /^## 2\. Trust properties.*$/mu, 2);
  const answers = block(text, /^## 4\. Invariant by invariant.*$/mu, 2);
  assert.ok(properties && answers, "section 2 or section 4 is missing");
  const ids = [...properties.matchAll(/^\| (T\d+) \|/gmu)].map((match) => match[1]);
  assert.ok(ids.length >= 12, `only ${ids.length} numbered invariants`);
  assert.equal(new Set(ids).size, ids.length, "an invariant id is used twice");
  for (const id of ids) {
    const row = new RegExp(`^\\| ${id} \\| (PRESERVED|CHANGED)`, "mu");
    assert.match(answers, row, `section 4 has no PRESERVED or CHANGED row for ${id}`);
  }
  assert.match(answers, /compensating control/iu);
});

test("D5 section 3 compares at least three designs, chooses one and specifies N1 to N6 with an attempt and an assertion", () => {
  const seam = block(read(), /^## 3\. The seam.*$/mu, 2);
  assert.ok(seam, "section 3 is missing");
  const designs = new Set([...seam.matchAll(/\bD-([A-F])\b/gu)].map((match) => match[1]));
  assert.ok(designs.size >= 3, `only ${designs.size} alternative designs are named`);
  assert.match(seam, /^Chosen: D-[A-F]\b/mu);
  for (let n = 1; n <= 6; n += 1) {
    const all = seam.match(new RegExp(`^#### N${n}\\b`, "gmu")) ?? [];
    assert.equal(all.length, 1, `N${n} has ${all.length} headings`);
    const body = block(seam, new RegExp(`^#### N${n}\\b.*$`, "mu"), 4);
    assert.match(body, /^Attempt: /mu, `N${n} names no attempt`);
    assert.match(body, /^Assertion: /mu, `N${n} names no assertion`);
  }
  assert.match(seam, /pluginIdentity/u);
});

test("D6 section 5 holds slice 0 and at least four further slices, each with a builder and a control slice", () => {
  const text = read();
  const slices = block(text, /^## 5\. The ordered slice list.*$/mu, 2);
  assert.ok(slices, "section 5 is missing");
  const numbers = [...slices.matchAll(/^### Slice (\d+)\b/gmu)].map((match) => Number(match[1]));
  assert.ok(numbers.includes(0), "slice 0 is missing");
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b), "the slices are not in order");
  const further = numbers.filter((n) => n > 0);
  assert.ok(further.length >= 4, `only ${further.length} slices after slice 0`);
  let controlled = 0;
  for (const n of numbers) {
    const body = block(slices, new RegExp(`^### Slice ${n}\\b.*$`, "mu"), 3);
    for (const label of ["Members", "Files", "Companion edits", "Depends on", "Frees", "Estimated lines moved", "Builder", "Control slice"]) {
      assert.match(body, new RegExp(`^- ${label}: \\S`, "mu"), `slice ${n} has no "${label}" line`);
    }
    assert.match(body, /^- Builder: (Fable max dispatch|ordinary deep Goldfish|PO ceremony)/mu, `slice ${n} names no admitted builder`);
    const control = /^- Control slice: (C\d+)\b/mu.exec(body);
    if (!control) continue;
    if (n > 0) controlled += 1;
    assert.match(slices, new RegExp(`^### Control slice ${control[1]}\\b`, "mu"), `control slice ${control[1]} of slice ${n} is not described`);
  }
  assert.ok(controlled >= 4, `only ${controlled} slices after slice 0 name a control slice`);
  for (const name of ["NEVER_LIFTABLE_KERNEL_PATHS", "DYNAMIC_IMPORT_EDGES", "LIB_INVERSION_OFFENDERS", "guard-maintenance-window-threat-model.md", "review-admission-read.mjs"]) {
    assert.ok(slices.includes(name), `section 5 does not name the companion surface ${name}`);
  }
});

test("D7 section 6 is the ADR draft, section 7 says what was not verified, and the appendix lists the draft's defects", () => {
  const text = read();
  const adr = block(text, /^## 6\. Draft text of the ADR.*$/mu, 2);
  assert.ok(adr, "section 6 is missing");
  assert.match(adr, /State-authority write seam between facade and cores/u);
  assert.match(adr, /docs\/adr\/0108-/u);
  const risks = block(text, /^## 7\. Risks.*$/mu, 2);
  assert.ok(risks, "section 7 is missing");
  assert.match(risks, /not verified/iu);
  const appendixStart = text.search(/^## Appendix A\b[^\n]*draft/imu);
  assert.ok(appendixStart > text.search(/^## 7\. Risks/mu), "the appendix of draft defects is missing or misplaced");
  const rows = [...text.slice(appendixStart).matchAll(/^\| A-(\d+) \|([^\n]*)$/gmu)];
  assert.ok(rows.length >= 8, `only ${rows.length} draft defects are recorded`);
  for (const row of rows) {
    const cells = row[2].split("|").map((cell) => cell.trim()).filter((cell) => cell.length > 0);
    assert.ok(cells.length >= 3, `row A-${row[1]} lacks the claim, the verdict or the line that shows it`);
  }
});

test("D8 the document carries no machine path and no local scratch location", () => {
  const text = read();
  for (const [label, pattern] of [
    ["a POSIX home path", /\/(?:home|Users|root)\/[A-Za-z0-9._-]+/u],
    ["a Windows drive path", /\b[A-Za-z]:\\/u],
    ["a mount or temp path", /(?:^|[\s`"'(])\/(?:mnt|tmp|var|private)\//mu],
    ["a file URL", /file:\/\/\//u],
    ["a local scratch location", /scratch\/agent-out/u],
  ]) assert.doesNotMatch(text, pattern, `the document contains ${label}`);
});
