// SPDX-License-Identifier: SUL-1.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { registerTestCaseCompletion } from "./test-case-completion.mjs";
const cases = [];
function test(name, run) { cases.push({ id: `ACD${String(cases.length + 1).padStart(3, "0")}`, name, run }); }
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { run, statePath } from "../scripts/pipeline-state.mjs";
import { PROPERTY_CLASSES } from "../scripts/architecture-fitness.mjs";
import { collectRigorJournalEntry, closeArchitectureFitnessDisposition, readCurrentArchitectureFitnessBindings } from "./rigor-lifecycle.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const [commit, tree] = execFileSync("git", ["-C", root, "rev-parse", "HEAD", "HEAD^{tree}"], { encoding: "utf8" }).trim().split("\n");
const candidate = { commit, tree };
const state = { activeFeature: { id: "fixture-feature", planPath: "specs/fixture/plan.md" }, rigorHistory: [] };
const available = value => ({ value, status: "available", sourceContract: "fixture" });
const deps = {
  currentCandidate: () => candidate,
  inferInputs: () => ({ actualPaths: available([]) }),
  planningSurface: () => ({ planPath: state.activeFeature.planPath, paths: [] }),
  protectedBaseline: () => ({ status: "unavailable" }),
  interruptionReport: () => ({ ok: false }),
  evaluateFitness: () => ({ schema: "pipeline.fitness-evidence.v1", outcomes: PROPERTY_CLASSES.map(row => ({
    classId: row.classId, propertyId: row.propertyId, outcome: row.classId === 7 ? "finding" : row.classId === 10 ? "unavailable" : "pass",
    details: `Fixture detail ${row.classId}` })) }),
};

test("pre-close producer retains each nonpass property and close consumer qualifies exact source", () => {
  const entry = collectRigorJournalEntry({ rootDir: root, state, boundary: "pre-close", selectedProfile: "epic",
    observedAt: "2026-10-24T00:00:00.000Z" }, deps);
  assert.equal(entry.body.fitnessProjection.dispositions.length, 2);
  const projection = entry.body.fitnessProjection;
  const bindings = readCurrentArchitectureFitnessBindings(root);
  assert.deepEqual(bindings, { model: projection.model, baseline: projection.baseline, map: projection.map });
  const close = closeArchitectureFitnessDisposition([entry], state.activeFeature.id, { candidate, bindings });
  assert.equal(close.status, "observed-open");
  assert.deepEqual(close.dispositions.map(row => [row.classId, row.observedOutcome, row.disposition]),
    [[7, "finding", "open"], [10, "unavailable", "open"]]);
  assert.equal(close.rigorObservationSha256, entry.entrySha256);
  assert.equal(closeArchitectureFitnessDisposition([entry], state.activeFeature.id,
    { candidate: { ...candidate, tree: "0".repeat(40) }, bindings }).status, "source-drift");
  assert.equal(closeArchitectureFitnessDisposition([entry], state.activeFeature.id,
    { candidate, bindings: { ...bindings, map: [] } }).dispositions.length, 10);
});

test("missing evaluator evidence stays unavailable with all ten open properties", () => {
  const entry = collectRigorJournalEntry({ rootDir: root, state, boundary: "pre-close", selectedProfile: "epic",
    observedAt: "2026-10-24T00:00:00.000Z" }, { ...deps, evaluateFitness: () => { throw new Error("fixture unavailable"); } });
  const close = closeArchitectureFitnessDisposition([entry], state.activeFeature.id, { candidate });
  assert.equal(close.status, "unavailable");
  assert.equal(close.fitnessProjectionSha256, null);
  assert.equal(close.dispositions.length, 10);
  assert.ok(close.dispositions.every(row => row.observedOutcome === "unavailable" && row.disposition === "open"));
});

test("actual State close producer persists the nonblocking unavailable fitness disposition", () => {
  // scratch/ is untracked: a fresh clone (scripts/run-parallel.mjs workers, Verify clones) has none until something creates it.
  mkdirSync(join(root, "scratch"), { recursive: true });
  const fixture = mkdtempSync(join(root, "scratch/g26-close-producer-"));
  try {
    execFileSync("git", ["init", "-q", fixture]);
    mkdirSync(join(fixture, "project"));
    const current = { schema: "pipeline.state.v0", planApproved: false, selectedProfile: "mini",
      activeFeature: { id: "close-producer", planPath: "specs/close-producer/prd.md", phase: "design" },
      updatedAt: "2026-10-24T00:00:00.000Z" };
    writeFileSync(statePath(fixture), JSON.stringify(current));
    // The existing controlled writer seam admits a legacy fixture close only;
    // production coordinator/audit admission remains covered by its originals.
    assert.equal(run(["close-feature", "--by", "Synthetic fixture operator", "--architecture-impact", "no-architecture-impact"], {
      dir: fixture, now: () => "2026-10-24T01:00:00.000Z", gitHead: () => ({ ok: false, error: "fixture unborn HEAD" }),
    }), 0);
    const closed = JSON.parse(readFileSync(statePath(fixture), "utf8"));
    assert.equal(closed.activeFeature, undefined);
    assert.equal(closed.closedFeatures[0].architectureFitness.status, "unavailable");
    assert.equal(closed.closedFeatures[0].architectureFitness.dispositions.length, 10);
    assert.equal(closed.closedFeatures[0].architectureFitness.rigorObservationSha256, closed.rigorHistory.at(-1).entrySha256);
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});

// C72 W4-P3 (C68): the module the feature close uses to retire the ADR drafts its approved design promoted. The accepted records are written by the real
// deriveAcceptedRecords (the writer approve-plan uses), so "the same decision" is checked against the real shape, not a hand-built copy.
async function promotedFixture() {
  const { deriveAcceptedRecords } = await import("./architecture-prospective-materialization.mjs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "c68-"));
  const sha = (value) => createHash("sha256").update(value).digest("hex");
  const put = (relative, text) => { mkdirSync(join(dir, relative, ".."), { recursive: true }); writeFileSync(join(dir, relative), text); return { path: relative, sha256: sha(text) }; };
  const rows = ["9998-first-choice", "9999-second-choice"].map((id) => {
    const name = `draft-${id.slice(5)}`;
    const markdownText = `# Draft: ${id}\n\n## Decision\nOne owner.\n`;
    const proposed = { schema: "pipeline.architecture-decision.v1", id: name, title: id, status: "proposed", digest: sha(markdownText), scope: "project", date: "2026-11-30" };
    const proposedMarkdown = put(`docs/adr/${name}.md`, markdownText); const proposedSidecar = put(`docs/adr/${name}.json`, `${JSON.stringify(proposed, null, 2)}\n`);
    const { acceptedMarkdown, acceptedSidecar } = deriveAcceptedRecords({ id, proposed, markdownText, choice: { schema: "x", origin: null, selections: [] } });
    const markdown = put(`docs/adr/${id}.md`, acceptedMarkdown); const sidecar = put(`docs/adr/${id}.json`, `${JSON.stringify(acceptedSidecar, null, 2)}\n`);
    return { id, proposedMarkdown, proposedSidecar, outputs: { markdown, sidecar } };
  });
  return { dir, rows, readRows: () => ({ ok: true, rows }), exists: (relative) => existsSync(join(dir, relative)) };
}

test("C68: the plan lists exactly the promoted drafts of the manifest rows, the close removes them, and a repeated close finds nothing to do", async () => {
  const { planPromotedDraftRetirement, retirePromotedDrafts } = await import("./close-retires-promoted-drafts.mjs");
  const f = await promotedFixture();
  try {
    writeFileSync(join(f.dir, "docs/adr/draft-unrelated.md"), "a draft the design did not promote\n");
    const plan = planPromotedDraftRetirement({ rootDir: f.dir, readRows: f.readRows });
    assert.equal(plan.ok, true, JSON.stringify(plan));
    assert.deepEqual(plan.remove, ["docs/adr/draft-first-choice.json", "docs/adr/draft-first-choice.md", "docs/adr/draft-second-choice.json", "docs/adr/draft-second-choice.md"]);
    assert.deepEqual(retirePromotedDrafts({ rootDir: f.dir, plan }), plan.remove);
    for (const path of plan.remove) assert.equal(f.exists(path), false, path);
    for (const row of f.rows) for (const ref of Object.values(row.outputs)) assert.equal(f.exists(ref.path), true, `${ref.path}: the accepted ADR stays`);
    assert.equal(f.exists("docs/adr/draft-unrelated.md"), true, "no draft-* glob: a draft the manifest does not name stays");
    const again = planPromotedDraftRetirement({ rootDir: f.dir, readRows: f.readRows });
    assert.deepEqual([again.ok, again.remove], [true, []]);
    assert.deepEqual(planPromotedDraftRetirement({ rootDir: f.dir, readRows: () => ({ ok: true, rows: [] }) }).remove, [], "a design that promotes nothing retires nothing");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("C68: a draft whose accepted ADR is missing stops the whole retirement with a typed refusal naming it, and nothing is removed", async () => {
  const { planPromotedDraftRetirement } = await import("./close-retires-promoted-drafts.mjs");
  const f = await promotedFixture();
  try {
    rmSync(join(f.dir, "docs/adr/9999-second-choice.md"));
    const plan = planPromotedDraftRetirement({ rootDir: f.dir, readRows: f.readRows });
    assert.deepEqual([plan.ok, plan.code], [false, "CLOSE-DRAFT-ACCEPTED-ADR-MISSING"]);
    assert.equal(plan.path, "docs/adr/draft-second-choice.md");
    assert.equal(plan.accepted, "docs/adr/9999-second-choice.md");
    assert.match(plan.detail, /draft-second-choice\.md is not retired: its accepted ADR docs\/adr\/9999-second-choice\.md does not exist; nothing was removed/u);
    for (const name of ["first-choice", "second-choice"]) for (const ext of ["md", "json"]) assert.equal(f.exists(`docs/adr/draft-${name}.${ext}`), true, "all or nothing: the good row's draft stays too");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("C68: an accepted ADR that is not the one the design bound, an edited draft and an unreadable design each refuse typed and remove nothing", async () => {
  const { planPromotedDraftRetirement } = await import("./close-retires-promoted-drafts.mjs");
  const mutations = [
    ["CLOSE-DRAFT-ACCEPTED-ADR-DIFFERS", (f) => writeFileSync(join(f.dir, "docs/adr/9998-first-choice.md"), "# ADR-9998: changed\n")],
    ["CLOSE-DRAFT-ACCEPTED-ADR-DIFFERS", (f) => { const path = join(f.dir, "docs/adr/9998-first-choice.json"); const value = JSON.parse(readFileSync(path, "utf8")); value.status = "proposed"; writeFileSync(path, JSON.stringify(value, null, 2)); f.rows[0].outputs.sidecar.sha256 = createHash("sha256").update(readFileSync(path)).digest("hex"); }],
    ["CLOSE-DRAFT-CHANGED", (f) => writeFileSync(join(f.dir, "docs/adr/draft-first-choice.md"), "an edit the signed bytes do not hold\n")],
    ["CLOSE-DRAFT-ROW-INVALID", (f) => { f.rows[0].proposedMarkdown.path = "docs/adr/../../outside.md"; }],
    ["CLOSE-DRAFT-DESIGN-UNREADABLE", (f) => { f.readRows = () => ({ ok: false, code: "CLOSE-DRAFT-DESIGN-UNREADABLE", detail: "unreadable" }); }],
  ];
  for (const [code, mutate] of mutations) {
    const f = await promotedFixture();
    try {
      mutate(f);
      const plan = planPromotedDraftRetirement({ rootDir: f.dir, readRows: f.readRows });
      assert.deepEqual([plan.ok, plan.code], [false, code], JSON.stringify(plan));
      if (code === "CLOSE-DRAFT-ACCEPTED-ADR-DIFFERS") assert.match(plan.detail, /nothing was removed/u);
      assert.equal(f.exists("docs/adr/draft-second-choice.md"), true);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  }
});

test("C68: the removal step deletes only promoted draft paths inside the project and needs an ok plan", async () => {
  const { retirePromotedDrafts } = await import("./close-retires-promoted-drafts.mjs");
  const f = await promotedFixture();
  try {
    for (const plan of [null, { ok: false, remove: [] }, { ok: true, remove: ["docs/adr/9998-first-choice.md"] }, { ok: true, remove: ["docs/adr/../draft-x.md"] }, { ok: true, remove: ["README.md"] }]) {
      assert.throws(() => retirePromotedDrafts({ rootDir: f.dir, plan }), /needs an ok plan|refusing to remove/u, JSON.stringify(plan));
    }
    assert.equal(f.exists("docs/adr/9998-first-choice.md"), true);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

if (cases.length !== 7) throw new Error("architecture-close-disposition-tests case count drift");
registerTestCaseCompletion({ cases, fd: Number(process.env.PIPELINE_VERIFY_CASE_COMPLETION_FD ?? "3"), maxBytes: 65536 });
