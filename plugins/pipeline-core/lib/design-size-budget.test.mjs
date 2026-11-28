// SPDX-License-Identifier: SUL-1.0
// C68 D18 (AC-191): the design size budget scales with the feature's complexity; it is measured and printed, never a refusal.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { renderArchitectureDesignSkeleton } from "./design-authoring.mjs";
import { DESIGN_SIZE_BUDGET_TABLE, countDesignWords, designSizeBudget, formatDesignSizeLine, measureDesignSize } from "./design-size-budget.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const CLI = join(here, "..", "scripts", "design-size-budget.mjs");
const words = (n) => Array.from({ length: n }, () => "word").join(" ");
const criteriaTable = (n) => `## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n${Array.from({ length: n }, (_, i) => `| AC-${i + 1} | WHEN event ${i + 1} happens, THE SYSTEM SHALL answer. | tests/x.test.mjs |`).join("\n")}\n`;
// A PRD whose architecture block holds `moduleCount` modules (the skeleton's one module, repeated under distinct ids and owned paths).
const prdWithModules = (moduleCount, body = "") => {
  const skeleton = renderArchitectureDesignSkeleton();
  const json = JSON.parse(skeleton.split("```pipeline-architecture-design\n")[1].split("\n```")[0]);
  const base = json.modules[0];
  json.modules = Array.from({ length: moduleCount }, (_, i) => ({ ...base, id: `module-${i}`, ownedPaths: [`src/m${i}/**`, `tests/m${i}/**`, `docs/contracts/m${i}.md`], publicContracts: [`docs/contracts/m${i}.md`], verificationEntryPoints: [`tests/m${i}/m.test.mjs`] }));
  json.implementationSurface = ["src/m0/a.mjs"];
  return `# PRD\n\n${body}\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(json, null, 2).replaceAll("REPLACE: ", "")}\n\`\`\`\n`;
};
const workspace = () => { const root = mkdtempSync(join(tmpdir(), "dsb-")); mkdirSync(join(root, "specs"), { recursive: true }); return root; };

test("DSB-1 a small feature gets a small budget from the starting table", () => {
  const budget = designSizeBudget({ profile: "feature", modules: 2, criteria: 5, adrs: 1 });
  assert.equal(budget.prd, 1200 + 2 * 120 + 5 * 40);
  assert.equal(budget.spec, 2000 + 2 * 150 + 5 * 120);
  assert.equal(budget.adr, 600);
  const empty = designSizeBudget({ profile: "feature", modules: 0, criteria: 0, adrs: 0 });
  assert.equal(empty.prd, 1200);
  assert.equal(empty.spec, 2000);
});

test("DSB-2 a large domain (40 modules, 150 criteria) gets a budget several times larger, never a fixed cap", () => {
  const small = designSizeBudget({ profile: "feature", modules: 2, criteria: 5, adrs: 1 });
  const large = designSizeBudget({ profile: "epic", modules: 40, criteria: 150, adrs: 12 });
  assert.equal(large.prd, 2500 + 40 * 120 + 150 * 40);
  assert.equal(large.spec, 4000 + 40 * 150 + 150 * 120);
  assert.ok(large.prd >= 4 * small.prd, `PRD ${large.prd} vs ${small.prd}`);
  assert.ok(large.spec >= 8 * small.spec, `Spec ${large.spec} vs ${small.spec}`);
  // strictly monotone in each complexity input: no two sizes share one value
  let previous = 0;
  for (const criteria of [0, 1, 10, 100, 1000, 5000]) { const next = designSizeBudget({ profile: "epic", modules: 3, criteria, adrs: 0 }).spec; assert.ok(next > previous); previous = next; }
  previous = 0;
  for (const modules of [0, 1, 10, 64, 500]) { const next = designSizeBudget({ profile: "epic", modules, criteria: 3, adrs: 0 }).prd; assert.ok(next > previous); previous = next; }
});

test("DSB-3 the constants live in one frozen table, marked provisional, and the profile selects the base", () => {
  assert.ok(Object.isFrozen(DESIGN_SIZE_BUDGET_TABLE));
  assert.ok(Object.isFrozen(DESIGN_SIZE_BUDGET_TABLE.prd) && Object.isFrozen(DESIGN_SIZE_BUDGET_TABLE.spec) && Object.isFrozen(DESIGN_SIZE_BUDGET_TABLE.adr));
  assert.match(readFileSync(join(here, "design-size-budget.mjs"), "utf8").split("\n").slice(0, 30).join("\n"), /provisional/iu);
  assert.ok(designSizeBudget({ profile: "epic", modules: 1, criteria: 1, adrs: 0 }).prd > designSizeBudget({ profile: "feature", modules: 1, criteria: 1, adrs: 0 }).prd);
  assert.throws(() => designSizeBudget({ profile: "mini", modules: 1, criteria: 1, adrs: 0 }), /profile/u);
  // a bad count is 0, never NaN
  assert.equal(designSizeBudget({ profile: "feature", modules: -3, criteria: "many", adrs: undefined }).prd, 1200);
});

test("DSB-4 the word count leaves out fenced code blocks and everything below the DE-REFERENCE-BELOW marker", () => {
  assert.equal(countDesignWords(`${words(10)}\n`), 10);
  assert.equal(countDesignWords(`${words(10)}\n\`\`\`js\n${words(500)}\n\`\`\`\n${words(5)}\n`), 15);
  assert.equal(countDesignWords(`${words(10)}\n~~~\n${words(500)}\n~~~\n${words(5)}\n`), 15);
  assert.equal(countDesignWords(`${words(10)}\n<!-- DE-REFERENCE-BELOW | agents: skip everything below this line -->\n${words(900)}\n`), 10);
  // table pipes and rule lines are not words
  assert.equal(countDesignWords("| a | b |\n|---|---|\n| c | d |\n"), 4);
  // an unclosed fence runs to the end of the text
  assert.equal(countDesignWords(`${words(3)}\n\`\`\`\n${words(50)}`), 3);
  // the marker only counts as a marker line, not a mention in prose
  assert.equal(countDesignWords(`the DE-REFERENCE-BELOW marker is explained here ${words(4)}`), 10);
});

test("DSB-5 measureDesignSize reads modules from the architecture block and criteria from the Spec rows", () => {
  const root = workspace();
  try {
    writeFileSync(join(root, "specs", "prd.md"), prdWithModules(3, words(300)));
    writeFileSync(join(root, "specs", "spec.md"), `# Spec\n\n${words(400)}\n\n${criteriaTable(7)}`);
    const result = measureDesignSize({ root, prdPath: "specs/prd.md", specPath: "specs/spec.md", adrPaths: [], profile: "feature" });
    assert.equal(result.ok, true);
    assert.deepEqual(result.inputs, { profile: "feature", modules: 3, criteria: 7, adrs: 0 });
    assert.equal(result.prd.budget, 1200 + 3 * 120 + 7 * 40);
    assert.equal(result.spec.budget, 2000 + 3 * 150 + 7 * 120);
    assert.equal(result.prd.status, "within");
    assert.equal(result.spec.status, "within");
    assert.ok(result.prd.words >= 300 && result.prd.words < 400, `PRD words ${result.prd.words} (the architecture block is a fenced block and not counted)`);
    assert.ok(result.spec.words >= 400);
    assert.match(result.line, /^Design size: PRD \d+ of 1840 words, Spec \d+ of 3290 words \(budget from profile feature, 3 modules, 7 criteria\)$/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("DSB-6 no architecture block counts as 0 modules, and the budget still derives from the criteria", () => {
  const root = workspace();
  try {
    writeFileSync(join(root, "specs", "prd.md"), `# PRD\n\n${words(50)}\n`);
    writeFileSync(join(root, "specs", "spec.md"), `# Spec\n\n${criteriaTable(2)}`);
    const result = measureDesignSize({ root, prdPath: "specs/prd.md", specPath: "specs/spec.md", profile: "epic" });
    assert.equal(result.ok, true);
    assert.equal(result.inputs.modules, 0);
    assert.equal(result.inputs.criteria, 2);
    assert.equal(result.prd.budget, 2500 + 2 * 40);
    assert.equal(result.spec.budget, 4000 + 2 * 120);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("DSB-7 a document over its budget is reported over and the line says why-or-shorten; a within document adds nothing", () => {
  const root = workspace();
  try {
    writeFileSync(join(root, "specs", "prd.md"), `# PRD\n\n${words(1300)}\n`);
    writeFileSync(join(root, "specs", "spec.md"), `# Spec\n\n${words(100)}\n\n${criteriaTable(1)}`);
    writeFileSync(join(root, "specs", "adr.md"), `# ADR\n\n${words(700)}\n`);
    const over = measureDesignSize({ root, prdPath: "specs/prd.md", specPath: "specs/spec.md", adrPaths: ["specs/adr.md"], profile: "feature" });
    assert.equal(over.prd.status, "over");
    assert.equal(over.spec.status, "within");
    assert.equal(over.adrs[0].status, "over");
    assert.equal(over.adrs[0].budget, 600);
    assert.match(over.line, /over the complexity budget: say why in the presentation to the PO, or shorten$/u);
    const within = measureDesignSize({ root, prdPath: "specs/prd.md", specPath: "specs/spec.md", profile: "epic" });
    assert.equal(within.prd.status, "within");
    assert.doesNotMatch(within.line, /over the complexity budget/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("DSB-8 an unreadable, absolute or escaping path never throws: not measured, with the reason", () => {
  const root = workspace();
  try {
    writeFileSync(join(root, "specs", "spec.md"), "# Spec\n");
    for (const prdPath of ["specs/missing.md", "/etc/hostname", "../outside.md", ""]) {
      const result = measureDesignSize({ root, prdPath, specPath: "specs/spec.md" });
      assert.equal(result.ok, false, prdPath);
      assert.match(result.line, /^Design size: not measured \(.+\)$/u);
    }
    assert.match(formatDesignSizeLine({ ok: false, reason: "no root" }), /^Design size: not measured \(no root\)$/u);
    assert.match(measureDesignSize({}).line, /^Design size: not measured/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const cli = (...args) => { const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" }); return { status: r.status, out: r.stdout.trim(), err: r.stderr }; };

test("DSB-9 the CLI prints the budget before any document exists (one JSON line, exit 0)", () => {
  const r = cli("--profile", "epic", "--modules", "40", "--criteria", "150");
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.split("\n").length, 1);
  const doc = JSON.parse(r.out);
  assert.equal(doc.schema, "pipeline.design-size-budget.v1");
  assert.equal(doc.ok, true);
  assert.equal(doc.budget.prd, 2500 + 40 * 120 + 150 * 40);
  assert.equal(doc.budget.spec, 4000 + 40 * 150 + 150 * 120);
  assert.equal(doc.budget.adr, 600);
});

test("DSB-10 the CLI measures documents and exits 0 even when a document is over; unreadable input is exit 0 not-measured", () => {
  const root = workspace();
  try {
    writeFileSync(join(root, "specs", "prd.md"), `# PRD\n\n${words(5000)}\n`);
    writeFileSync(join(root, "specs", "spec.md"), `# Spec\n\n${criteriaTable(3)}`);
    const r = cli("--root", root, "--prd", "specs/prd.md", "--spec", "specs/spec.md", "--profile", "feature");
    assert.equal(r.status, 0, r.err);
    const doc = JSON.parse(r.out);
    assert.equal(doc.schema, "pipeline.design-size-budget.v1");
    assert.equal(doc.prd.status, "over");
    assert.match(doc.line, /over the complexity budget/u);
    const missing = cli("--root", root, "--prd", "specs/none.md", "--spec", "specs/spec.md");
    assert.equal(missing.status, 0);
    assert.equal(JSON.parse(missing.out).ok, false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const flat = (path) => readFileSync(join(here, "..", path), "utf8").replace(/\s+/gu, " ");

test("DSB-12 the kickoff reference ties depth to complexity, names the budget command and keeps the follow-up-question rule", () => {
  const reference = flat("skills/pipeline-start/references/kickoff-design.md");
  assert.doesNotMatch(reference, /over brevity/u);
  assert.match(reference, /Cover every material input completely\./u);
  assert.match(reference, /The depth follows the feature's complexity: once the module and criterion counts are known, run `node plugins\/pipeline-core\/scripts\/design-size-budget\.mjs --profile <feature\|epic> --modules <n> --criteria <n>` and write to that budget/u);
  assert.match(reference, /A large domain \(for example a banking CRM with many modules and criteria\) gets a comprehensive PRD and Spec per phase, and a small feature gets a short one\./u);
  assert.match(reference, /Going over the budget is allowed when the reason is told to the PO\./u);
  assert.match(reference, /treat the gap as a prompt to ask the user follow-up questions against it before drafting, not as license to write a thin PRD from the goal alone\./u);
});

// Partial end-to-end (the Verify-registered present-plan suites are outside this change's write scope): the wiring is pinned in source here;
// the printed line was observed once in a real present-plan run (design-approval-route.e2e.test.mjs DABR001) and is reported in the notes.
test("DSB-13 present-plan prints the advisory line from the library: advisory only, within its line budget", () => {
  const source = readFileSync(join(here, "..", "scripts", "pipeline-state-c34-13.mjs"), "utf8");
  assert.match(source, /import \{ measureDesignSize \} from "\.\.\/lib\/design-size-budget\.mjs";/u);
  assert.match(source, /console\.log\(measureDesignSize\(\{ root: dir, prdPath: submitted\.planPath, specPath: submitted\.specPath, profile: submitted\.profile \}\)\.line\);/u);
  assert.ok(source.split("\n").length <= 1000, "pipeline-state-c34-13.mjs stays at or below 1000 lines");
});

test("DSB-11 the CLI exits 2 on a usage error", () => {
  for (const args of [[], ["--profile", "epic"], ["--profile", "mini", "--modules", "1", "--criteria", "1"], ["--profile", "epic", "--modules", "x", "--criteria", "1"], ["--prd", "a.md"], ["--bogus"], ["--profile", "feature", "--modules", "1", "--criteria", "1", "--prd", "a.md", "--spec", "b.md"]]) {
    const r = cli(...args);
    assert.equal(r.status, 2, args.join(" "));
    assert.equal(JSON.parse(r.out).ok, false);
  }
});
