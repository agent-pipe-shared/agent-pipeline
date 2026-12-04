// SPDX-License-Identifier: SUL-1.0
/**
 * Pin: acceptance criteria are examined as whole user journeys and state transitions, not only as units (C20 finding G20-27, AC-108).
 * Item: sprint-alfred-epic.c20-g2027-acceptance-criteria-are-examined-as-whole-user-journeys-and-state-transitions.
 *
 * Origin: the Codex greenfield report P0 row "Produktfehler und unzureichende Examiner" - green unit tests missed stored-HTML execution,
 * play without a timer, an overwrite after an import with the same revision and the loss of the rescue candidate.
 *
 * Points (each case is written from these, not from the code):
 *  J1 a Spec whose user-facing criterion names no journey is NOT ready: typed code PLR-HANDOFF-NO-JOURNEY at the plan hand-off,
 *     naming every such criterion and one runnable repair; a Spec that names journeys and the asserted effect is ready.
 *  J2 an effect that is only "text changed" does not count as an assertion on the actual effect.
 *  J3 a criterion is not user-facing only by an explicit, reasoned tag; a bare "not user-facing" tag is not an exemption.
 *  J4 the Spec template, the Critic review template and the Goldfish test-authorship briefing (template AND generated text) carry the
 *     duty, root and vendored copy byte-identical; the readiness reviewer asks the question.
 *  J5 the close readback reports journey coverage PER criterion as covered / not covered, never a bare count; unreadable is unknown.
 * Reads the real files; the Spec fixtures are written to a temporary project directory.
 */
import rawTest from "node:test";
import { gatedTestFunction, sourceCheckoutGate } from "./source-checkout-gate.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
// Only the cases that read the repository-root templates need the checkout.
const gatedTest = gatedTestFunction(sourceCheckoutGate(root, ["templates/spec.md", "templates/prompts/critic-review.md", "templates/prompts/goldfish-task.md"]), rawTest);
const NEEDS_CHECKOUT = /^(P6 templates|J4 |J6 )/u;
const test = (name, ...rest) => (NEEDS_CHECKOUT.test(name) ? gatedTest : rawTest)(name, ...rest);
const read = (rel) => readFileSync(join(root, rel), "utf8").replace(/\r\n/g, "\n");
const flat = (text) => text.replace(/\s+/g, " ");
const has = (text, pattern, message) => assert.ok(pattern.test(text), message);
const load = async (rel) => {
  const mod = await import(new URL(`../../${rel}`, import.meta.url)).catch(() => null);
  assert.ok(mod, `plugins/pipeline-core/${rel} must exist and load`);
  return mod;
};

const TABLE_HEAD = ["# Spec", "", "## Acceptance criteria", "", "| # | Criterion | Evidence |", "|---|---|---|"];
const spec = (...rows) => [...TABLE_HEAD, ...rows, ""].join("\n");
const RELOAD = "WHEN the user imports a backup, THE SYSTEM SHALL keep the current candidate.";
const JOURNEYS = "Journeys: import from the menu and from the drop zone; reload in the middle of the import; a second import after an error; two imports at once. Asserts: the stored candidate still equals the pre-import candidate byte for byte.";
// The Evidence cell names no test path on purpose: a path would send the hand-off inspection to git, which a temporary directory is not.
const UNJOURNEYED = `| AC-1 | ${RELOAD} | named suite |`;
const JOURNEYED = `| AC-1 | ${RELOAD} ${JOURNEYS} | named suite |`;
const INTERNAL = "| AC-2 | WHEN the parser reads an empty list, THE SYSTEM SHALL return an empty list. | named suite |";

function withProject(specText, run) {
  const dir = mkdtempSync(join(tmpdir(), "g2027-"));
  try {
    mkdirSync(join(dir, "specs", "feat"), { recursive: true });
    writeFileSync(join(dir, "specs", "feat", "spec.md"), specText);
    return run(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const handoff = async (specText) => {
  const { inspectPlanDeliveryHandoff } = await load("lib/plan-handoff-readiness.mjs");
  return withProject(specText, (dir) => inspectPlanDeliveryHandoff(
    { rootDir: dir, specPath: "specs/feat/spec.md", expectedSpecSha256: createHash("sha256").update(readFileSync(join(dir, "specs", "feat", "spec.md"))).digest("hex") },
    { observeScope: () => ({ requiresEnforcement: true }) }));
};

test("J1 a governed Spec whose user-facing criterion names no journey is not ready, with a typed code, the criterion and a repair", async () => {
  const { PLAN_HANDOFF_CODES, planHandoffRefusal } = await load("lib/plan-handoff-readiness.mjs");
  assert.ok(PLAN_HANDOFF_CODES.includes("PLR-HANDOFF-NO-JOURNEY"));
  const verdict = await handoff(spec(UNJOURNEYED, INTERNAL));
  assert.equal(verdict.ok, false, JSON.stringify(verdict));
  assert.equal(verdict.code, "PLR-HANDOFF-NO-JOURNEY");
  assert.match(verdict.message, /AC-1/u);
  assert.doesNotMatch(verdict.message, /AC-2/u, "an internal criterion is not accused");
  const text = planHandoffRefusal("submit-plan", verdict);
  assert.match(text, /Repair: .*Journeys:.*Asserts:/u, "the repair names the clause to add");
  assert.match(text, /then run submit-plan again/u);
});

test("J1 the same Spec with the journeys and the asserted effect is ready", async () => {
  const verdict = await handoff(spec(JOURNEYED, INTERNAL));
  assert.equal(verdict.ok, true, JSON.stringify(verdict));
  assert.equal(verdict.code, "PLR-HANDOFF-READY");
  // C75 L1 (R-7, greenfield 070_15): a real HTML tag outside a code span (a known element with or without attributes, or a closing tag) is no unfilled placeholder;
  // a template placeholder still is one, and so is a bare tag name that is also a placeholder word.
  const clauseWith = (token) => spec(`| AC-1 | ${RELOAD} Journeys: open the board; reload in the middle of the import. Asserts: the page holds ${token} and the stored candidate stays unchanged. | named suite |`);
  for (const tag of ['<script type="module">', "</script>", '<div class="board">', '<canvas id="stage"></canvas>', '<input type="text" disabled>', '<link rel="icon" href="x.png"/>', "<br>", "<p>"]) {
    const ready = await handoff(clauseWith(tag));
    assert.equal(ready.ok, true, `${tag} is a real tag: ${JSON.stringify(ready)}`);
  }
  for (const placeholder of ["<project root>", "<TODO>", "<trigger>", "<test file>", "<title>", "<path>", "<label>", "<input>", "<the actual effect>"]) {
    const refused = await handoff(clauseWith(placeholder));
    assert.equal(refused.code, "PLR-HANDOFF-NO-JOURNEY", `${placeholder} stays a placeholder: ${JSON.stringify(refused)}`);
    assert.match(refused.message, /AC-1/u);
  }
});

// C32 (Claude greenfield 2026-11-19): the Spec author read a plugin test file to learn the clause shape, because the reference only named it.
// The example row of the kickoff reference is a worked criterion: with its clauses the hand-off admits it, with the clauses cut it refuses it.
test("J8 the example criterion of the kickoff reference passes the hand-off, and the same row without its clauses does not", async () => {
  const reference = flat(read("plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"));
  const example = reference.match(/`(\| AC-3 \|[^`]*?\|)`/u)?.[1];
  assert.ok(example, "the kickoff reference carries a worked criterion row (| AC-3 | ... |)");
  assert.match(example, /Journeys:.*Asserts:/u);
  const ready = await handoff(spec(example));
  assert.equal(ready.ok, true, JSON.stringify(ready));
  const bare = example.replace(/ Journeys:.*?(?= \| named suite \|$)/u, "");
  assert.doesNotMatch(bare, /Journeys:/u);
  const refused = await handoff(spec(bare));
  assert.equal(refused.code, "PLR-HANDOFF-NO-JOURNEY", JSON.stringify(refused));
});

// C32 F7 (Claude greenfield 2026-11-19): a German Spec written with transliterated umlauts was rewritten in full 1.5 minutes later. The kickoff reference says it once, where the language is bound.
test("J9 the kickoff reference says to write the document language with its own characters, never transliterated", () => {
  const reference = flat(read("plugins/pipeline-core/skills/pipeline-start/references/kickoff-design.md"));
  assert.match(reference, /Write the chosen language with its own characters from the first draft, never transliterated: German with `ä`, `ö`, `ü` and `ß`, not `ae`, `oe`, `ue` and `ss`\./u);
});

// C29 G6 (Glossover): the hand-off admitted a Spec as soon as one row was locatable, so a row the registration cannot locate passed it,
// submit-plan's registration refused it afterwards, and the journey gaps only surfaced on the attempt after that.
test("J1/G6 a criterion row the registration cannot locate is refused at the hand-off, together with the journey gaps, in one refusal", async () => {
  const { PLAN_HANDOFF_CODES, planHandoffRefusal } = await load("lib/plan-handoff-readiness.mjs");
  assert.ok(PLAN_HANDOFF_CODES.includes("PLR-HANDOFF-CRITERION-UNSUPPORTED"));
  const unlocated = `- **AC-7 (part 1):** ${RELOAD}`;
  const verdict = await handoff(spec(UNJOURNEYED, INTERNAL, "", unlocated));
  assert.equal(verdict.ok, false, JSON.stringify(verdict));
  assert.equal(verdict.code, "PLR-HANDOFF-CRITERION-UNSUPPORTED");
  assert.match(verdict.message, /AC-7/u, "the unlocatable row is named");
  assert.match(verdict.message, /Also: .*AC-1/u, "the journey gap of the same Spec is named in the same refusal");
  const text = planHandoffRefusal("submit-plan", verdict);
  assert.match(text, /Repair: re-render every named criterion row/u);
  assert.match(text, /registration refuses the same rows as CAC-CRITERION-UNSUPPORTED/u, "the registration's own code is named");
  assert.match(text, /re-rendered user-facing row needs its `Journeys:` and `Asserts:`/u, "an unlocatable row's journey gap is not visible yet, so the repair names it");
  assert.match(text, /then run submit-plan again/u);
  const alone = await handoff(spec(JOURNEYED, INTERNAL, "", unlocated));
  assert.equal(alone.code, "PLR-HANDOFF-CRITERION-UNSUPPORTED");
  assert.doesNotMatch(alone.message, /Also:/u, "no journey clause when every user-facing criterion names its journeys");
});

test("J1 the clause works in a bullet criterion with an indented continuation line too", async () => {
  const { inspectSpecJourneys } = await load("lib/spec-journey-coverage.mjs");
  const body = (extra) => ["# Spec", "", "## Acceptance criteria", "", `- **AC-3:** ${RELOAD}`, ...extra, ""].join("\n");
  assert.deepEqual(inspectSpecJourneys(body([])).notCovered, ["AC-3"]);
  assert.deepEqual(inspectSpecJourneys(body([`  ${JOURNEYS}`])).notCovered, []);
});

test("J2 journeys without an effect assertion, or an effect that is only 'text changed', do not count", async () => {
  const { inspectSpecJourneys } = await load("lib/spec-journey-coverage.mjs");
  const only = (clause) => inspectSpecJourneys(spec(`| AC-1 | ${RELOAD} ${clause} | t |`)).criteria[0];
  assert.equal(only("Journeys: menu import; reload mid import.").status, "not-covered");
  assert.deepEqual(only("Journeys: menu import; reload mid import.").missing, ["effect"]);
  assert.equal(only("Journeys: menu import. Asserts: text changed.").status, "not-covered");
  assert.equal(only("Journeys: menu import. Asserts: the label is updated.").status, "not-covered");
  assert.equal(only("Asserts: the stored candidate is unchanged.").status, "not-covered");
  assert.deepEqual(only("Asserts: the stored candidate is unchanged.").missing, ["journeys"]);
  assert.equal(only("Journeys: <list the journeys>. Asserts: <effect>.").status, "not-covered", "a skeleton placeholder is no journey");
  assert.equal(only("Journeys: {{every entry path; reload}}. Asserts: {{the actual effect}}.").status, "not-covered", "the Spec template's own placeholder is no journey");
  assert.equal(only("Journeys: menu import. Asserts: the stored candidate is unchanged after reload.").status, "covered");
  // C32 (second Antigravity greenfield report): comparison operators are no placeholder, a skeleton still is one wherever it stands.
  assert.equal(only("Journeys: timer runs idle; reload mid-game. Asserts: the remaining time is < 1800000 ms while playing and >= 1800000 ms after the reset.").status, "covered", "a comparison is no placeholder");
  assert.equal(only("Journeys: reload; second tap. Asserts: a<b holds and c>d holds in the stored record.").status, "covered", "an operator glued to a word is no placeholder");
  assert.equal(only("Journeys: <every entry path; reload in the middle of a transition>. Asserts: the stored record holds the new title.").status, "not-covered", "the generated skeleton's long placeholder is still one");
  assert.equal(only("Journeys: reload; second tap. Asserts: the stored record holds <the actual effect>.").status, "not-covered", "a placeholder after prose is still one");
  // C75 GW-5 (greenfield 070_15, Antigravity): an HTML literal in a code span is literal text, and one outside a code span is named in the entry.
  assert.equal(only("Journeys: open the board; reload. Asserts: the page holds no `<script>` element after the import.").status, "covered", "a literal in a code span is no placeholder");
  // C75 P R-7 (QG-04 restatement, written justification): this case asserted that a bare `<script>` outside a code span reads as a placeholder and is named. R-7 (greenfield 070_15) established the opposite for a REAL
  // HTML tag: the hand-off (C75 L1) masks it, so the close readback and the briefing, which share inspectSpecJourneys, must not disagree with it. The naming assertion stays, on a placeholder that is no element
  // (`<the stored state>`); the real tags (`<script>`, `<script type="module">`, a closing tag) are asserted covered below.
  const named = only("Journeys: open the board; reload. Asserts: the page holds <the stored state> after the import.");
  assert.equal(named.status, "not-covered", "outside a code span a skeleton placeholder is still one");
  assert.equal(named.placeholder, "<the stored state>", "the entry names the literal that read as a placeholder");
  for (const tag of ["<script>", '<script type="module">', '<script type="module" src="app.js"></script>', "</script>", '<a href="x">', "<br/>"]) {
    assert.equal(only(`Journeys: open the board; reload. Asserts: the page holds no ${tag} element after the import.`).status, "covered", `R-7: a real HTML tag is no placeholder: ${tag}`);
  }
  // the names that are placeholder words stay placeholders unless they carry an attribute, and a non-element stays one (the same rule as the hand-off)
  for (const word of ["<title>", "<path>", "<label>", "<project root>", "<TODO>", "<trigger>", "<test file>"]) {
    assert.equal(only(`Journeys: open the board; reload. Asserts: the page holds ${word} after the import.`).status, "not-covered", `R-7: ${word} stays a placeholder`);
  }
  assert.equal(only('Journeys: open the board; reload. Asserts: the page holds <label for="x"> after the import.').status, "covered", "a placeholder-word element with an attribute is a real tag");
  // one rule for the three readers: the close readback and the briefing (inspectSpecJourneys) agree with the hand-off (plan-handoff-readiness), here on a Spec carrying the tag
  const tagged = spec(`| AC-1 | ${RELOAD} Journeys: open the board; reload. Asserts: the page holds no <script type="module"> element after the import. | t |`);
  assert.deepEqual(inspectSpecJourneys(tagged).covered, ["AC-1"], "R-7: the Spec readers no longer disagree on a real tag");
});

test("J3 only a reasoned 'not user-facing' tag exempts a criterion; the explicit user-facing tag forces the duty", async () => {
  const { inspectSpecJourneys } = await load("lib/spec-journey-coverage.mjs");
  const one = (text) => inspectSpecJourneys(spec(`| AC-1 | ${text} | t |`)).criteria[0];
  assert.equal(one("WHEN the user opens the page, THE SYSTEM SHALL show it. [not user-facing: logging only]").status, "not-user-facing");
  assert.equal(one("WHEN the user opens the page, THE SYSTEM SHALL show it. [not user-facing]").status, "not-covered", "no reason, no exemption");
  assert.equal(one("WHEN the user opens the page, THE SYSTEM SHALL show it. [not user-facing: {{reason}}]").status, "not-covered", "an unfilled reason exempts nothing");
  assert.equal(one("WHEN the cache expires, THE SYSTEM SHALL refill it. [user-facing]").status, "not-covered");
  assert.equal(one("WHEN the cache expires, THE SYSTEM SHALL refill it.").status, "not-user-facing");
  assert.equal(inspectSpecJourneys(spec()).criteria.length, 0);
});

test("J4 the Spec template, the Critic template and the Goldfish test-authorship briefing carry the journey duty (root = vendored copy)", () => {
  const spec = flat(read("templates/spec.md"));
  for (const needle of ["Journeys:", "Asserts:", "[user-facing]", "reload in the middle of a transition", "concurrent import", "every dynamic text context", "second action after an error"]) {
    assert.ok(spec.includes(needle), `templates/spec.md names "${needle}"`);
  }
  // `has` instead of assert.match: a failing assert.match prints the whole template.
  for (const rel of ["templates/prompts/critic-review.md", "plugins/pipeline-core/templates/prompts/critic-review.md"]) {
    const text = flat(read(rel));
    has(text, /Journey coverage/u, `${rel} names journey coverage`);
    has(text, /a missing journey is a finding/u, `${rel} makes a missing journey a finding`);
  }
  for (const rel of ["templates/prompts/goldfish-task.md", "plugins/pipeline-core/templates/prompts/goldfish-task.md"]) {
    const text = flat(read(rel));
    has(text, /Journey coverage/u, `${rel} names journey coverage`);
    has(text, /actual effect/u, `${rel} demands an assertion on the actual effect`);
    has(text, /not only "text changed"/u, `${rel} rules out "text changed" alone`);
    has(text, /Each finding is an example of its failure class/u, `${rel} makes a correction repair the failure class (PO tile 2026-11-09)`);
  }
  has(flat(read("plugins/pipeline-core/lib/dispatch-briefing-build.mjs")), /Failure classes: when this assignment repairs a review finding or a reported defect/u, "the generated briefing carries the failure-class duty on every runner");
  for (const name of ["critic-review", "goldfish-task"]) {
    assert.equal(read(`templates/prompts/${name}.md`), read(`plugins/pipeline-core/templates/prompts/${name}.md`), `${name}: root and vendored copy are byte-identical`);
  }
});

test("J4 the generated Goldfish briefing and the readiness reviewer carry the duty", () => {
  const build = flat(read("plugins/pipeline-core/lib/dispatch-briefing-build.mjs"));
  has(build, /whole user journeys/u, "the generated test-first block names whole user journeys");
  has(build, /actual effect/u, "the generated test-first block demands the actual effect");
  const reviewer = flat(read("plugins/pipeline-core/agents/readiness-reviewer.md"));
  has(reviewer, /PLR-HANDOFF-NO-JOURNEY/u, "the readiness reviewer names the typed code");
  has(reviewer, /journey/iu, "the readiness reviewer asks about journeys");
});

// Codex greenfield report (candidate 27): a valid but empty import replaced every stored record. A data operation's journeys
// name recoverability and unintended valid input, in the Spec template and in the readiness review (a question, not a block).
test("J6 a data operation's journeys name recoverability and unintended valid input in the Spec template and the readiness review", () => {
  const spec = flat(read("templates/spec.md"));
  has(spec, /deletes, replaces, imports or migrates stored data/u, "templates/spec.md names data operations");
  has(spec, /recoverability/u, "templates/spec.md asks for recoverability");
  has(spec, /unintended valid input/u, "templates/spec.md asks for unintended valid input");
  const reviewer = flat(read("plugins/pipeline-core/agents/readiness-reviewer.md"));
  has(reviewer, /recoverability and unintended valid input/u, "the readiness reviewer asks both questions");
  has(reviewer, /not a block/u, "the question never blocks");
});

// C31-B12 (AC-112, PO decision 2026-11-19): ONE fixed readiness question about an expensive decision no module declares in adrReferences.
test("J7 the readiness reviewer asks one fixed question about an expensive decision with no adrReferences entry, as a question with the create-adr command", () => {
  const reviewer = flat(read("plugins/pipeline-core/agents/readiness-reviewer.md"));
  has(reviewer, /expensive to reverse/u, "the item names the decision that is expensive to reverse");
  for (const kind of ["data shape", "public interface", "security boundary", "cross-module contract", "technology choice"]) {
    assert.ok(reviewer.includes(kind), `the item names "${kind}"`);
  }
  has(reviewer, /no entry in any module's `adrReferences`/u, "the item names adrReferences");
  has(reviewer, /DESIGN-QUESTION[^.]*never a blocking finding|question, never a blocking finding/u, "the answer is a question, never a blocking finding");
  has(reviewer, /create-adr\.mjs --root <root> --slug <slug> --title "<title>"/u, "the item names the create-adr command");
  has(reviewer, /--from-design/u, "the item names the --from-design form");
  has(reviewer, /says explicitly when there is none/u, "the reviewer says when there is none");
});

test("J5 the close readback reports journey coverage per criterion as covered / not covered, never a bare count", async () => {
  const { closeQualityReadback, QUALITY_ROW_IDS } = await load("lib/close-quality-readback.mjs");
  assert.ok(QUALITY_ROW_IDS.includes("journey-coverage"));
  const rowFor = (readers) => closeQualityReadback({ featureId: "feat", readers }).find((row) => row.id === "journey-coverage");
  const bytes = (text) => ({ readBytes: (rel) => { if (rel !== "specs/feat/spec.md") throw new Error("absent"); return Buffer.from(text); } });
  const mixed = rowFor(bytes(spec(JOURNEYED, UNJOURNEYED.replace("AC-1", "AC-4"), INTERNAL)));
  assert.equal(mixed.status, "missing");
  assert.match(mixed.evidence, /AC-1: covered/u);
  assert.match(mixed.evidence, /AC-4: not covered/u);
  assert.doesNotMatch(mixed.evidence, /AC-2/u);
  assert.match(mixed.remedy, /Journeys:/u);
  const covered = rowFor(bytes(spec(JOURNEYED, INTERNAL)));
  assert.equal(covered.status, "present");
  assert.match(covered.evidence, /AC-1: covered/u);
  assert.equal(rowFor(bytes(spec(INTERNAL))).status, "not-applicable");
  assert.equal(rowFor({}).status, "unknown", "no reader, no claim");
  assert.equal(rowFor({ readBytes: () => { throw new Error("x"); } }).status, "unknown");
});

// --- C73 G4a (Codex greenfield 070_15 CX3/CX10, Claude greenfield 070_15 S5c; AC-264 is the closest accepted criterion, PRD and Spec unchanged) ---
// CX3: the vertical-slice gate released on a journey criterion id alone, so a storage slice briefed against a journey criterion passed as "vertical".
// A first slice is user-reachable when its write scope runs through more than one module of the design (entry, route, view and storage never live in one layer).
const MODULES = [{ id: "core", ownedPaths: ["src/core/**"] }, { id: "api", ownedPaths: ["src/api/**"] }, { id: "ui", ownedPaths: ["src/ui/**"] }];
const SPEC_J = spec(JOURNEYED);
const gateInput = (over = {}) => ({ moduleId: "api", moduleCount: 3, planSliceIds: ["slice-core", "slice-api", "slice-ui"], integrated: ["thin"], specText: SPEC_J,
  profile: "feature", modules: MODULES, criteriaOf: () => ["AC-1"], ...over });

test("J10 CX3 a slice that carries the journey criterion but stays inside one module is a technical base: the refusal stays and names it", async () => {
  const { verticalSliceFirstWarning } = await load("scripts/dispatch-briefing.mjs");
  const base = verticalSliceFirstWarning(gateInput({ scopeOf: () => ["src/core/store.mjs", "src/core/store.test.mjs"] }));
  assert.equal(base?.refused, true, "the storage slice does not release the module cut");
  assert.equal(base.code, "DBG-VERTICAL-SLICE-FIRST");
  assert.match(base.message, /thin/u, "the confined slice is named");
  assert.match(base.message, /module core/u, "and the one module its write scope stays inside");
  assert.match(base.message, /user-reachable/u);
  for (const part of ["entry", "route", "view", "storage", "failure case"]) assert.ok(base.message.includes(part), `the message states the reach element "${part}"`);
  assert.match(base.message, /as its own package without "module"/u, "the existing next step is kept");
});

test("J10 CX3 a slice whose write scope runs through more than one module releases; an unreadable scope keeps today's release; a mix releases", async () => {
  const { verticalSliceFirstWarning } = await load("scripts/dispatch-briefing.mjs");
  assert.equal(verticalSliceFirstWarning(gateInput({ scopeOf: () => ["src/core/store.mjs", "src/api/route.mjs", "src/ui/view.mjs"] })), null, "entry to storage across the modules");
  assert.equal(verticalSliceFirstWarning(gateInput({ scopeOf: () => ["src/core/store.mjs", "src/ui/view.mjs"] })), null, "two modules are enough");
  for (const unreadable of [() => null, () => [], () => { throw new Error("queue unreadable"); }, undefined]) {
    assert.equal(verticalSliceFirstWarning(gateInput({ scopeOf: unreadable })), null, "no readable scope, no new refusal");
  }
  assert.equal(verticalSliceFirstWarning(gateInput({ scopeOf: () => ["tests/e2e/flow.test.mjs"] })), null, "a scope no module owns is not judged confined");
  assert.equal(verticalSliceFirstWarning(gateInput({ modules: undefined, scopeOf: () => ["src/core/store.mjs"] })), null, "no module list, no judgement");
  const mixed = verticalSliceFirstWarning(gateInput({ integrated: ["storage", "thin"], scopeOf: (id) => (id === "storage" ? ["src/core/store.mjs"] : ["src/core/a.mjs", "src/ui/b.mjs"]) }));
  assert.equal(mixed, null, "one user-reachable journey slice is enough");
});

test("J10 CX3 the tightening touches only the refusal: mini keeps its silence, a non-journey criterion still does not release", async () => {
  const { verticalSliceFirstWarning } = await load("scripts/dispatch-briefing.mjs");
  const confined = () => ["src/core/store.mjs"];
  assert.equal(verticalSliceFirstWarning(gateInput({ profile: "mini", scopeOf: confined })), null, "under mini a slice outside the cut still silences the warning");
  assert.equal(verticalSliceFirstWarning(gateInput({ criteriaOf: () => ["AC-9"], scopeOf: () => ["src/core/a.mjs", "src/ui/b.mjs"] }))?.refused, true, "a slice with another criterion releases nothing");
  assert.equal(verticalSliceFirstWarning(gateInput({ integrated: [], scopeOf: confined }))?.refused, true);
});

test("J10 CX3 the wave gate reads the same reach: the storage slice keeps the module cut held, the slice through the modules lifts it", async () => {
  const { verticalSliceWaveGate } = await load("scripts/dispatch-briefing.mjs");
  const dir = mkdtempSync(join(tmpdir(), "g4a-"));
  try {
    const design = { schema: "pipeline.architecture-design.v1", repositoryKind: "greenfield", disposition: { decision: "approved-scoped", scope: ["specs/", "src/", "tests/", "architecture/"], rationale: "fixture" },
      modules: ["core", "api"].map((id) => ({ id, responsibility: `the ${id} module`, nonResponsibilities: [], ownedPaths: [`src/${id}/**`], publicContracts: [`src/${id}/index.mjs`], allowedDependencies: id === "api" ? ["core"] : [], authorityEffects: [], verificationEntryPoints: [`tests/${id}.test.mjs`], adrReferences: [] })),
      implementationSurface: ["src/core/index.mjs", "src/api/index.mjs"], fitnessModel: { schema: "pipeline.fitness-model.v1", profileId: "fixture", revision: 1, allowedBoundaryCrossings: [], antiFragmentationPolicy: { minimumModuleFiles: 1 } } };
    mkdirSync(join(dir, "specs", "feat"), { recursive: true });
    writeFileSync(join(dir, "specs", "prd.md"), `# PRD\n\n\`\`\`pipeline-architecture-design\n${JSON.stringify(design, null, 2)}\n\`\`\`\n`);
    writeFileSync(join(dir, "specs", "feat", "spec.md"), SPEC_J);
    const row = (writeScope) => ({ id: "thin", state: "ready", writeScope, delivery: { itemId: "item-1", criteria: ["AC-1"], criterionLocator: { criterionId: "AC-1" } } });
    const deps = (rows) => ({ planProfile: () => "feature", projectState: () => ({ activeFeature: { planPath: "specs/prd.md" }, planSubmission: { specPath: "specs/feat/spec.md" } }), integratedSliceIds: () => ["thin"], queueRows: () => rows });
    const held = verticalSliceWaveGate(dir, deps([row(["src/core/store.mjs"])]));
    assert.equal(held?.code, "DBG-VERTICAL-SLICE-FIRST", "storage only: still held");
    assert.match(held.message, /module core/u);
    assert.equal(verticalSliceWaveGate(dir, deps([row(["src/core/store.mjs", "src/api/route.mjs"])])), null, "through both modules: released");
    assert.equal(verticalSliceWaveGate(dir, deps([{ ...row(["src/core/store.mjs"]), writeScope: undefined }])), null, "a row with no readable scope keeps today's release");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// CX10: the PRD promised four editable display names, no criterion covered it, no form shipped and neither the Critic nor the acceptance caught it.
// The readiness hand-off lists the PRD scope lines no criterion maps to: an advisory on a READY verdict (never a refusal, never a PO gate).
const SHARE = "| AC-1 | WHEN a player opens a shared link, THE SYSTEM SHALL load the shared game. Journeys: open the link from the menu and from a message; reload in the middle of the load; a second open after an error; two opens at once. Asserts: the stored game equals the shared game. | named suite |";
const prdWith = (...lines) => ["# PRD", "", "## What", "A game.", "", "## Scope", ...lines, "", "## Non-goals", "- nothing else", ""].join("\n");
async function handoffWithPrd(prdText, specText, deps = {}) {
  const { inspectPlanDeliveryHandoff } = await load("lib/plan-handoff-readiness.mjs");
  return withProject(specText, (dir) => {
    if (prdText !== null) writeFileSync(join(dir, "specs", "feat", "prd.md"), prdText);
    return inspectPlanDeliveryHandoff(
      { rootDir: dir, specPath: "specs/feat/spec.md", expectedSpecSha256: createHash("sha256").update(readFileSync(join(dir, "specs", "feat", "spec.md"))).digest("hex") },
      { observeScope: () => ({ requiresEnforcement: true }), ...deps });
  });
}

test("J11 CX10 a PRD scope promise no criterion maps to is an advisory on the ready verdict, named with its line; mapped, out-of-scope and path-only lines are not", async () => {
  const prd = prdWith("- Players open a shared game link", "- Four editable display names for the teams", "- Offline play [out of scope: next release]", "- `src/app/index.mjs`", "- Team colours stay editable (AC-1)", "- Reset a match (AC-77)");
  const verdict = await handoffWithPrd(prd, spec(SHARE));
  assert.equal(verdict.ok, true, JSON.stringify(verdict));
  assert.equal(verdict.code, "PLR-HANDOFF-READY");
  const advisory = verdict.advisories.find((entry) => entry.code === "PLR-HANDOFF-SCOPE-UNMAPPED");
  assert.ok(advisory, JSON.stringify(verdict.advisories));
  assert.match(advisory.message, /Four editable display names for the teams/u, "the promise is named");
  assert.match(advisory.message, /Reset a match \(AC-77\)/u, "a reference to a criterion the Spec does not have maps nothing");
  assert.doesNotMatch(advisory.message, /shared game link/u, "a line a criterion covers is not accused");
  assert.doesNotMatch(advisory.message, /Offline play/u, "an explicit out-of-scope line is not accused");
  assert.doesNotMatch(advisory.message, /src\/app/u, "a file-path-only line is no promise");
  assert.doesNotMatch(advisory.message, /Team colours/u, "an explicit criterion id of the Spec maps the line");
  assert.match(advisory.message, /never a block/u);
  assert.match(advisory.message, /\[out of scope: <reason>\]/u, "the repair names the explicit way out");
});

test("J11 CX10 no PRD, no Scope section, a fully mapped scope and an unreadable PRD give no advisory and never block", async () => {
  for (const prd of [null, "# PRD\n\n## What\nA game.\n", prdWith("- Players open a shared game link"), prdWith(), "\u0000￿ not utf8 \u0000"]) {
    const verdict = await handoffWithPrd(prd, spec(SHARE));
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
    assert.equal(verdict.advisories, undefined, JSON.stringify(prd));
  }
  const { inspectScopePromises } = await load("lib/spec-journey-coverage.mjs");
  assert.deepEqual(inspectScopePromises(undefined, spec(SHARE)), { status: "not-applicable", unmapped: [] });
  const many = inspectScopePromises(prdWith(...Array.from({ length: 30 }, (_, index) => `- Quarterly ${["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"][index % 6]} export ${index}`)), spec(SHARE));
  assert.equal(many.status, "unmapped");
  assert.ok(many.unmapped.length >= 30, "the pure reading lists every unmapped line; the advisory text bounds its own length");
  const advisory = (await handoffWithPrd(prdWith(...Array.from({ length: 30 }, (_, index) => `- Quarterly export number ${["alpha", "bravo", "charlie", "delta"][index % 4]} ${index}`)), spec(SHARE))).advisories[0];
  assert.ok(advisory.message.length < 2500, `bounded text: ${advisory.message.length}`);
});

// S5c / F:49 (Claude greenfield 070_15): the design required browser-e2e while Playwright was unavailable and nothing flagged it before Verify.
const BROWSER_SPEC = (extra = "") => spec(`${SHARE.slice(0, -"| named suite |".length)}| command:browser-smoke ${extra}|`);
test("J12 S5c a Spec that requires browser-e2e on a host that cannot produce it gets an advisory naming the cause and the fallback route; ready, declared fallback and unreadable capability do not", async () => {
  const unavailable = { schema: "pipeline.browser-capability-readback.v1", state: "host-dependency-missing", code: "BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE", notice: "Browser evidence is unavailable here" };
  const consumer = { readConsumerVerify: () => ({ baseline: [{ id: "browser-smoke" }], areas: [] }) };
  const withCapability = (readback) => ({ ...consumer, browserCapability: () => readback });
  const verdict = await handoffWithPrd(null, BROWSER_SPEC(), withCapability(unavailable));
  assert.equal(verdict.ok, true, JSON.stringify(verdict));
  const advisory = verdict.advisories?.find((entry) => entry.code === "PLR-HANDOFF-EVIDENCE-UNATTAINABLE");
  assert.ok(advisory, JSON.stringify(verdict));
  assert.match(advisory.message, /browser-e2e/u);
  assert.match(advisory.message, /BEP-BROWSER-HOST-DEPENDENCY-UNAVAILABLE/u, "the capability code is named");
  assert.match(advisory.message, /--fallback-evidence/u, "the declared fallback route is named");
  assert.match(advisory.message, /never a block/u);
  for (const readback of [{ ...unavailable, state: "ready", code: "BEP-BROWSER-E2E-READY" }, { ...unavailable, state: "unknown", code: "BCR-NO-PROBE" }, undefined, null]) {
    assert.equal((await handoffWithPrd(null, BROWSER_SPEC(), withCapability(readback))).advisories, undefined, JSON.stringify(readback));
  }
  assert.equal((await handoffWithPrd(null, BROWSER_SPEC("fallback: static evidence, browser-e2e recorded UNAVAILABLE "), withCapability(unavailable))).advisories, undefined, "a Spec that declares its fallback is not flagged");
  assert.equal((await handoffWithPrd(null, BROWSER_SPEC(), { ...consumer, browserCapability: () => { throw new Error("probe fault"); } })).ok, true, "a capability fault never blocks");
  let asked = 0;
  const plain = await handoffWithPrd(null, spec(SHARE), { browserCapability: () => { asked += 1; return unavailable; } });
  assert.equal(plain.advisories, undefined);
  assert.equal(asked, 0, "a Spec that requires no browser evidence never asks for the capability");
});
