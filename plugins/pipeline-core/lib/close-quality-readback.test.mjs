// SPDX-License-Identifier: SUL-1.0
// AC-239: the close reads back which quality artefacts exist for the change. Readers are injected; no repository fixture is needed.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { QUALITY_ROW_IDS, HANDOVER_FRESHNESS_BOUND_MS, closeQualityReadback, buildAuditIndex } from "./close-quality-readback.mjs";

const FEATURE = "feature";
const SEC = "evidence/security-latest.v2.json";
const SEC_VERDICT = "evidence/security-latest.v2.verdict.json";
const CRITIC_DIR = `specs/${FEATURE}/evidence/critic`;

// A reader set describing a change where every artefact exists.
const full = (over = {}) => ({
  exists: (p) => new Set([SEC, SEC_VERDICT, `${CRITIC_DIR}/pk-1/report.md`, "docs/state.md"]).has(p),
  listDir: (p) => (p === CRITIC_DIR ? ["pk-1"] : p === "docs/adr" ? ["0001-x.md"] : []),
  architectureImpact: () => "architecture-decision-added",
  rigorHistory: () => [{ body: { featureId: FEATURE, fitnessProjection: { outcomes: [] } } }],
  handoverUpdatedMs: () => 1_000_000,
  headCommitMs: () => 1_000_000 + 1000,
  ...over,
});
const rows = (readers) => Object.fromEntries(closeQualityReadback({ root: "<root>", featureId: FEATURE, readers }).map((r) => [r.id, r]));

// QG-04 restatement (C20 G20-27, AC-108): the original five ids are unchanged and keep their order and shape; the readback gained a sixth,
// appended row, "journey-coverage", whose cases live in lib/pins/acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs. `full()`
// carries no Spec reader, so that row is "unknown" here (never "present" without a signal), and the original "every row is present"
// assertion now covers the five original rows.
// CGF-08 / CGF-23 (AC-108): the fitness row stays in its closed shape and its status rules; the evidence text now labels the verdict
// (candidate, observation date, report-only, source currency not re-checked) and lists the open report-only classes beside "present".
test("CGF-23 the architecture-fitness evidence labels the observation and lists the open report-only classes beside a present row", () => {
  const COMMIT = "a".repeat(40), TREE = "b".repeat(40);
  const history = (outcomes) => () => [{ body: { featureId: FEATURE, observedAt: "2026-11-09T09:00:00.000Z", candidate: { commit: COMMIT, tree: TREE }, fitnessProjection: { outcomes } } }];
  const open = rows(full({ rigorHistory: history([{ classId: 2, propertyId: "p2", outcome: "pass" }, { classId: 3, propertyId: "p3", outcome: "finding" }]) }))["architecture-fitness"];
  assert.equal(open.status, "present");
  for (const part of ["report-only", "a".repeat(12), "2026-11-09T09:00:00.000Z", "open report-only: 3 (1)"]) assert.ok(open.evidence.includes(part), `${part} in ${open.evidence}`);
  assert.deepEqual(Object.keys(open).sort(), ["evidence", "id", "remedy", "status"]);
  const clean = rows(full({ rigorHistory: history([{ classId: 2, propertyId: "p2", outcome: "pass" }]) }))["architecture-fitness"];
  assert.ok(clean.evidence.includes("no open report-only class"), clean.evidence);
  assert.equal(rows(full())["architecture-fitness"].status, "present", "a bare projection stays present, typed unobserved");
});

// QG-04 restatement (candidate 30k K16, AC-112): the six ids above keep their order and shape; the readback gained a seventh, appended,
// report-only row "risk-trace" (cases below). `full()` carries no Spec reader, so journey-coverage and risk-trace are "unknown" here.
// QG-04 restatement (candidate 32, second Antigravity report): the seven ids keep their order and shape; the readback gained an eighth, appended,
// report-only row "readme-filled" (cases below).
test("AC-239: exactly the eight ids, in order, with the closed row shape", () => {
  const list = closeQualityReadback({ root: "<root>", featureId: FEATURE, readers: full() });
  assert.deepEqual(QUALITY_ROW_IDS, ["security-scan", "adr-decision", "architecture-fitness", "critic-report-file", "handover-freshness", "journey-coverage", "risk-trace", "readme-filled"]);
  assert.deepEqual(list.map((r) => r.id), [...QUALITY_ROW_IDS]);
  for (const row of list) {
    assert.deepEqual(Object.keys(row).sort(), ["evidence", "id", "remedy", "status"]);
    assert.ok(["present", "missing", "not-applicable", "unknown"].includes(row.status));
  }
  assert.ok(list.filter((r) => r.id !== "journey-coverage" && r.id !== "risk-trace" && r.id !== "readme-filled").every((r) => r.status === "present"), JSON.stringify(list));
  assert.equal(list.find((r) => r.id === "readme-filled").status, "not-applicable", "`full()` has no README");
  assert.equal(list.find((r) => r.id === "journey-coverage").status, "unknown");
  assert.equal(list.find((r) => r.id === "risk-trace").status, "unknown");
});

// C71 W-U4 (ADR-0105 addendum): a PRD naming a non-technical audience without a `[user-guide: <language>]` Spec criterion is an open item of the
// journey-coverage row (the closed row list is unchanged); a covering criterion or no marker adds nothing.
test("C71 W-U4: a missing user-guide criterion is an open item of the journey-coverage row, never present", () => {
  const spec = (tag) => `# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n| AC-1 | WHEN the user opens the app, THE SYSTEM SHALL show the list. Journeys: reload in the middle. Asserts: the stored list holds three rows. ${tag} | named suite |\n`;
  const withFiles = (prd, specText) => rows(full({ readBytes: (rel) => { if (rel === `specs/${FEATURE}/prd.md`) return Buffer.from(prd); if (rel === `specs/${FEATURE}/spec.md`) return Buffer.from(specText); throw new Error("absent"); } }))["journey-coverage"];
  const open = withFiles("Audience: non-technical (German)\n", spec(""));
  assert.equal(open.status, "missing");
  assert.ok(open.evidence.includes("user guide for non-technical readers in German: no criterion"), open.evidence);
  assert.ok(open.remedy.includes("[user-guide: German]"), open.remedy);
  assert.equal(withFiles("Audience: non-technical (German)\n", spec("[user-guide: German]")).status, "present");
  assert.equal(withFiles("# PRD\n", spec("")).status, "present");
});

// C32: the report-only readme-filled row reports the onboarding skeleton sentence, as a hint (the chain guide lists a missing row as advice, never a gate).
test("C32 readme-filled: present without the skeleton sentence, missing with the remedy while it is there, not-applicable without a README, unknown when unreadable", () => {
  const readme = (text, exists = true) => rows(full({ exists: (rel) => (rel === "README.md" ? exists : true), readBytes: (rel) => Buffer.from(rel === "README.md" ? text : "x") }))["readme-filled"];
  const filled = readme("# App\n\nStart: npm start\nTest: npm test\n");
  assert.equal(filled.status, "present");
  assert.equal(filled.evidence, "README.md");
  const skeleton = readme("# App\n\n## Start\nNot filled yet. State the exact command that starts the product and what to expect\n");
  assert.equal(skeleton.status, "missing");
  assert.match(skeleton.remedy, /state the exact command that starts the product and the command that runs the tests.*a hint, never a gate/u);
  assert.equal(readme("", false).status, "not-applicable");
  assert.equal(rows(full({ exists: () => true, readBytes: () => { throw new Error("boom"); } }))["readme-filled"].status, "unknown");
  assert.equal(rows(full({ exists: undefined }))["readme-filled"].status, "unknown", "a missing reader is never 'present'");
  assert.deepEqual(Object.keys(skeleton).sort(), ["evidence", "id", "remedy", "status"]);
});

// AC-112 (candidate 30k K16, stage S2): the report-only risk-trace row reads the Spec's closed risk table through inspectSpecRiskTrace.
const SPEC_PATH = `specs/${FEATURE}/spec.md`;
const TRACE_TEST = "plugins/pipeline-core/lib/x.test.mjs";
const riskSpec = (...rows) => Buffer.from(`# Spec\n\n| id | source | statement | trace |\n|---|---|---|---|\n${rows.map((r) => `| ${r} |`).join("\n")}\n`);
const withSpec = (bytes, over = {}) => full({
  readBytes: (p) => { if (p !== SPEC_PATH) throw new Error("absent"); if (bytes === null) throw new Error("unreadable"); return bytes; },
  exists: (p) => new Set([SEC, SEC_VERDICT, `${CRITIC_DIR}/pk-1/report.md`, "docs/state.md", TRACE_TEST]).has(p),
  ...over,
});

test("AC-112 risk-trace: unknown when the Spec cannot be read or a read throws, never present without a signal", () => {
  const row = rows(withSpec(null))["risk-trace"];
  assert.equal(row.status, "unknown");
  assert.match(row.remedy, /Spec/u);
  assert.equal(rows(full())["risk-trace"].status, "unknown");
  const thrown = rows(withSpec(riskSpec(`R-1 | PRD | s | ${TRACE_TEST}`), { exists: () => { throw new Error("boom"); } }))["risk-trace"];
  assert.equal(thrown.status, "unknown");
});

test("AC-112 risk-trace: not-applicable when the Spec has no risk table (a Spec older than the table never reads missing)", () => {
  const row = rows(withSpec(Buffer.from("# Spec\n\nno table\n")))["risk-trace"];
  assert.equal(row.status, "not-applicable");
  assert.equal(row.remedy, null);
});

test("AC-112 risk-trace: a fully traced table is present and the evidence lists each row's status", () => {
  const row = rows(withSpec(riskSpec(`R-1 | PRD | s | ${TRACE_TEST}`, "R-2 | PRD | s | not-applicable: runner never offers it")))["risk-trace"];
  assert.equal(row.status, "present");
  assert.ok(row.evidence.includes(SPEC_PATH) && row.evidence.includes("R-1: covered") && row.evidence.includes("R-2: not-applicable"), row.evidence);
  assert.equal(row.remedy, null);
});

test("AC-112 risk-trace: untraced rows make the row missing with the ids listed and a named step; stale and malformed rows too", () => {
  const untraced = rows(withSpec(riskSpec(`R-1 | PRD | s | ${TRACE_TEST}`, "R-2 | PRD | s | ", "R-3 | PRD | s | gone.test.mjs", "R-4 | PRD | s | see the PRD")))["risk-trace"];
  assert.equal(untraced.status, "missing");
  for (const part of ["R-1: covered", "R-2: untraced", "R-3: stale", "R-4: malformed"]) assert.ok(untraced.evidence.includes(part), untraced.evidence);
  assert.match(untraced.remedy, /R-2, R-3, R-4/u);
  assert.match(untraced.remedy, /trace/u);
  assert.doesNotMatch(untraced.remedy, /R-1/u);
});

test("AC-112 risk-trace: report-only, the six earlier rows are unchanged beside a missing risk-trace row", () => {
  const withMissing = rows(withSpec(riskSpec("R-1 | PRD | s | ")));
  const without = rows(withSpec(Buffer.from("no table")));
  for (const id of QUALITY_ROW_IDS.filter((i) => i !== "risk-trace")) assert.deepEqual(withMissing[id], without[id], id);
  assert.equal(withMissing["risk-trace"].status, "missing");
});

test("AC-239 security-scan: present with the envelope path, missing with the scan command, unknown when unreadable", () => {
  assert.equal(rows(full())["security-scan"].evidence, SEC);
  const missing = rows(full({ exists: () => false }))["security-scan"];
  assert.equal(missing.status, "missing");
  assert.match(missing.remedy, /security-scan\.mjs/u);
  const unknown = rows(full({ exists: () => { throw new Error("boom"); } }))["security-scan"];
  assert.equal(unknown.status, "unknown");
});

test("G20-25 security-scan: a readable scan result puts the four-state reading in the evidence, never a bare present for a skipped scanner", () => {
  const scan = JSON.stringify({ scanners: [{ tool: "gitleaks", status: "SKIPPED", classification: "binary_missing" }, { tool: "semgrep", status: "PASS", classification: "success" }] });
  const row = rows(full({ readBytes: (p) => { if (p !== "evidence/security-latest.json") throw new Error("unexpected"); return Buffer.from(scan); } }))["security-scan"];
  assert.equal(row.status, "present");
  assert.match(row.evidence, /gitleaks: not executed/u);
  assert.match(row.evidence, /semgrep: passed/u);
  assert.match(row.evidence, /osv-scanner: not applicable/u);
  assert.equal(rows(full({ readBytes: () => Buffer.from("not json") }))["security-scan"].evidence, SEC); // unreadable result: the bare path
});

test("C29-C3 security-scan: an empty or unreadable v2 capability plan is named open beside the scanner states, never left to read as passed", () => {
  // Codex run 3 (C3, PO tile 2026-11-13 "only honest display"): the v2 plan was empty and reporting only while the row said present.
  const scan = JSON.stringify({ scanners: [{ tool: "semgrep", status: "PASS", classification: "success" }] });
  const verdict = (plan) => JSON.stringify({ schema: "pipeline.security-verdict.v2", exitAuthority: "v1-blocking-logic", plan, verdict: { blocking: false }, capabilityOutcomes: {}, controls: [] });
  const withVerdict = (text) => rows(full({ readBytes: (p) => { if (p === "evidence/security-latest.json") return Buffer.from(scan); if (p === SEC_VERDICT && text !== null) return Buffer.from(text); throw new Error("absent"); } }))["security-scan"];
  assert.match(withVerdict(verdict({ required: [], optional: [] })).evidence, /semgrep: passed; license-check: not applicable; trivy: not applicable; v2 capability plan empty, reporting only: capability controls open\)$/u);
  assert.match(withVerdict(null).evidence, /; v2 scope unavailable\)$/u);
  const planned = withVerdict(verdict({ required: ["cap.sast"], optional: [] })).evidence;
  assert.match(planned, /v2 verdict reporting only, exit by v1\)$/u); assert.doesNotMatch(planned, /plan empty|unavailable/u);
});

test("AC-239 adr-decision: present, not-applicable when no decision qualifies, missing when claimed but absent, unknown without a signal", () => {
  assert.equal(rows(full())["adr-decision"].status, "present");
  assert.equal(rows(full({ architectureImpact: () => "no-architecture-impact" }))["adr-decision"].status, "not-applicable");
  assert.equal(rows(full({ listDir: () => [] }))["adr-decision"].status, "missing");
  const unknown = rows(full({ architectureImpact: () => null }))["adr-decision"];
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.remedy, null);
  // Every ADR path the design names must exist; the check takes precedence over a not-applicable impact (report-only).
  const promised = ["docs/adr/0001-a.md", "docs/adr/0002-b.md"];
  const withPromise = (paths, over = {}) => full({ architectureImpact: () => "no-architecture-impact", promisedAdrPaths: () => paths, exists: (p) => new Set([...promised.slice(0, 1), ...(over.have ?? [])]).has(p), ...(over.readers ?? {}) });
  const allThere = rows(withPromise(promised, { have: [promised[1]] }))["adr-decision"];
  assert.equal(allThere.status, "present");
  assert.match(String(allThere.evidence), /0001-a\.md/u);
  assert.match(String(allThere.evidence), /0002-b\.md/u);
  const gap = rows(withPromise(promised))["adr-decision"];
  assert.equal(gap.status, "missing");
  assert.match(gap.remedy, /docs\/adr\/0002-b\.md/u);
  assert.doesNotMatch(gap.remedy, /0001-a\.md/u);
  assert.match(gap.remedy, /architecture-decision/u);
  // Absent, throwing or null reader, and an empty array, leave every existing impact outcome unchanged.
  for (const reader of [undefined, () => { throw new Error("x"); }, () => null, () => []]) {
    assert.equal(rows(full({ promisedAdrPaths: reader }))["adr-decision"].status, "present");
    assert.equal(rows(full({ promisedAdrPaths: reader, architectureImpact: () => "no-architecture-impact" }))["adr-decision"].status, "not-applicable");
    assert.equal(rows(full({ promisedAdrPaths: reader, listDir: () => [] }))["adr-decision"].status, "missing");
    assert.equal(rows(full({ promisedAdrPaths: reader, architectureImpact: () => null }))["adr-decision"].status, "unknown");
  }
});

test("AC-239 adr-decision: the evidence lists every named ADR path with whether it exists, report-only", () => {
  const promised = ["docs/adr/0001-a.md", "docs/adr/0002-b.md"];
  const gap = rows(full({ architectureImpact: () => "no-architecture-impact", promisedAdrPaths: () => promised, exists: (p) => p === promised[0] }))["adr-decision"];
  assert.equal(gap.status, "missing");
  assert.match(String(gap.evidence), /docs\/adr\/0001-a\.md: exists/u);
  assert.match(String(gap.evidence), /docs\/adr\/0002-b\.md: missing/u);
  const ok = rows(full({ promisedAdrPaths: () => promised, exists: () => true }))["adr-decision"];
  assert.equal(ok.status, "present");
  assert.match(String(ok.evidence), /docs\/adr\/0002-b\.md: exists/u);
  // Report-only: the readback never throws and the other rows keep their outcome.
  assert.equal(rows(full({ promisedAdrPaths: () => promised, exists: () => false }))["security-scan"].status, "missing");
});

// AC-112 (candidate 31 lane L4, stage 1), QG-04 restatement of the two AC-239 cases above: the exact-path rule stays (a promised path that exists is
// present) and the old remedy text stays (it still names the architecture-decision skill), but a promised path is now ALSO matched by slug, because the
// design names a number that bind-adr-proposals assigns later, and each absent slug gets a runnable create-adr command (the old remedy named none).
const adrLayout = (files) => ({ exists: (p) => p === "docs/adr/0001-storage.md" && files.includes("0001-storage.md"), listDir: (p) => (p === "docs/adr" ? files : []) });
const adrPromise = (paths, files, over = {}) => rows(full({ architectureImpact: () => "no-architecture-impact", promisedAdrPaths: () => paths, ...adrLayout(files), ...over }))["adr-decision"];
test("AC-112 adr-decision: a promised path counts present when an accepted record with the same slug and another number exists", () => {
  const present = adrPromise(["docs/adr/0003-storage.md"], ["0001-storage.md", "0001-storage.json"]);
  assert.equal(present.status, "present");
  assert.match(String(present.evidence), /docs\/adr\/0003-storage\.md: exists as docs\/adr\/0001-storage\.md/u);
  assert.equal(present.remedy, null);
  // A draft (draft-<slug>) is not an accepted record; another slug is not a match either.
  assert.equal(adrPromise(["docs/adr/0003-storage.md"], ["draft-storage.md", "draft-storage.json"]).status, "missing");
  assert.equal(adrPromise(["docs/adr/0003-storage.md"], ["0001-storage-layer.md"]).status, "missing");
  assert.equal(adrPromise(["docs/adr/0003-storage.md"], ["0001-storage.json"]).status, "missing");
});

test("AC-112 adr-decision: per absent slug the remedy names the runnable create-adr command with a title derived from the slug", () => {
  const gap = adrPromise(["docs/adr/0003-storage.md", "docs/adr/0004-event-bus-choice.md", "docs/adr/0005-other.md"], ["0001-other.md"]);
  assert.equal(gap.status, "missing");
  assert.match(gap.remedy, /create-adr\.mjs --root <root> --slug storage --title "Storage"/u);
  assert.match(gap.remedy, /create-adr\.mjs --root <root> --slug event-bus-choice --title "Event bus choice"/u);
  assert.doesNotMatch(gap.remedy, /--slug other/u, "a slug that exists as an accepted record gets no command");
  assert.match(gap.remedy, /architecture-decision/u, "the old remedy text stays");
  // A promised path that has no <number>-<slug>.md shape still reads by exact path and gets no create-adr command.
  const odd = adrPromise(["docs/adr/notes.md"], []);
  assert.equal(odd.status, "missing");
  assert.doesNotMatch(odd.remedy, /create-adr\.mjs/u);
});

test("AC-112 adr-decision: an injected adrDraftStates reader appends the draft states to the evidence and steers the remedy away from a second create-adr", () => {
  const drafts = [{ slug: "storage", path: "docs/adr/draft-storage.md", state: "unbound", acceptedId: null }, { slug: "bus", path: "docs/adr/draft-bus.md", state: "bound", acceptedId: "0002-bus" }];
  const gap = adrPromise(["docs/adr/0003-storage.md", "docs/adr/0004-cache.md"], [], { adrDraftStates: () => drafts });
  assert.equal(gap.status, "missing");
  assert.match(gap.evidence, /drafts: docs\/adr\/draft-storage\.md: unbound; docs\/adr\/draft-bus\.md: bound/u);
  assert.doesNotMatch(gap.remedy, /--slug storage --title/u, "create-adr would refuse a slug that already has a draft");
  assert.match(gap.remedy, /docs\/adr\/draft-storage\.md exists \(unbound\)/u);
  assert.match(gap.remedy, /bind-adr-proposals\.mjs/u);
  assert.match(gap.remedy, /create-adr\.mjs --root <root> --slug cache --title "Cache"/u);
  // A materialized draft of the promised slug counts present even when the listing cannot show it.
  assert.equal(adrPromise(["docs/adr/0003-storage.md"], [], { adrDraftStates: () => [{ slug: "storage", path: "docs/adr/draft-storage.md", state: "materialized", acceptedId: "0001-storage" }] }).status, "present");
  // Without a reader, with a throwing one or with garbage the row is exactly the reader-less row (never a refusal, never a throw).
  const bare = adrPromise(["docs/adr/0003-storage.md"], []);
  for (const reader of [undefined, () => { throw new Error("x"); }, () => null, () => [], () => [{ nope: 1 }]]) {
    const same = adrPromise(["docs/adr/0003-storage.md"], [], { adrDraftStates: reader });
    assert.deepEqual(same, bare);
  }
  // The draft states also ride on the impact-derived rows; the row shape stays closed and a not-applicable row stays bare.
  const decided = rows(full({ adrDraftStates: () => drafts }))["adr-decision"];
  assert.equal(decided.status, "present");
  assert.match(decided.evidence, /drafts: docs\/adr\/draft-storage\.md: unbound/u);
  assert.deepEqual(Object.keys(decided).sort(), ["evidence", "id", "remedy", "status"]);
  assert.equal(rows(full({ architectureImpact: () => "no-architecture-impact", adrDraftStates: () => drafts }))["adr-decision"].evidence, null);
});

test("AC-239 architecture-fitness: present from a recorded run for this feature, missing with the command, unknown without history", () => {
  assert.equal(rows(full())["architecture-fitness"].status, "present");
  const missing = rows(full({ rigorHistory: () => [{ body: { featureId: "other", fitnessProjection: {} } }] }))["architecture-fitness"];
  assert.equal(missing.status, "missing");
  assert.match(missing.remedy, /architecture-fitness\.mjs/u);
  assert.equal(rows(full({ rigorHistory: () => null }))["architecture-fitness"].status, "unknown");
});

test("AC-239 critic-report-file: present with the report path, missing with the export command, unknown when the directory cannot be listed", () => {
  assert.equal(rows(full())["critic-report-file"].evidence, `${CRITIC_DIR}/pk-1/report.md`);
  const missing = rows(full({ listDir: (p) => (p === "docs/adr" ? ["a.md"] : []) }))["critic-report-file"];
  assert.equal(missing.status, "missing");
  assert.match(missing.remedy, /session-critic-finalizer\.mjs export --root <root> --request <request\.json>/u);
  assert.equal(rows(full({ listDir: (p) => { if (p === CRITIC_DIR) throw new Error("x"); return []; } }))["critic-report-file"].status, "unknown");
});

// Candidate 19 (Codex greenfield F6): three rounds, the first FAIL, the last PASS. The row names the passing round, never the old FAIL.
test("AC-239 critic-report-file: names the passing round when receipts are readable, missing when every round failed, legacy answer when a receipt is unreadable", () => {
  const three = (verdicts, over = {}) => {
    const dirs = ["pk-1", "pk-2", "pk-3"];
    const reports = new Set(dirs.map((d) => `${CRITIC_DIR}/${d}/report.md`));
    return full({
      exists: (p) => reports.has(p) || [SEC, SEC_VERDICT, "docs/state.md"].includes(p),
      listDir: (p) => (p === CRITIC_DIR ? dirs : p === "docs/adr" ? ["0001-x.md"] : []),
      readBytes: (p) => {
        const index = dirs.findIndex((d) => p === `${CRITIC_DIR}/${d}/receipt.json`);
        if (index < 0 || verdicts[index] === undefined) throw new Error("no receipt");
        return Buffer.from(JSON.stringify({ reviewPass: verdicts[index] }));
      },
      ...over,
    });
  };
  const passing = rows(three([false, false, true]))["critic-report-file"];
  assert.equal(passing.status, "present");
  assert.equal(passing.evidence, `${CRITIC_DIR}/pk-3/report.md`);
  assert.equal(rows(three([true, false, false]))["critic-report-file"].evidence, `${CRITIC_DIR}/pk-1/report.md`, "a later fail does not hide the earlier pass");
  const failed = rows(three([false, false, false]))["critic-report-file"];
  assert.equal(failed.status, "missing");
  assert.match(failed.remedy, /no passing review/u);
  const unreadable = rows(three([]))["critic-report-file"];
  assert.equal(unreadable.status, "present");
  assert.equal(unreadable.evidence, `${CRITIC_DIR}/pk-1/report.md`, "an unreadable receipt keeps the legacy answer");
});

test("AC-239 handover-freshness: within the bound present, older than the bound missing, unreadable unknown", () => {
  assert.equal(rows(full())["handover-freshness"].evidence, "docs/state.md");
  const stale = rows(full({ headCommitMs: () => 1_000_000 + HANDOVER_FRESHNESS_BOUND_MS + 1 }))["handover-freshness"];
  assert.equal(stale.status, "missing");
  assert.equal(rows(full({ handoverUpdatedMs: () => null }))["handover-freshness"].status, "unknown");
  assert.ok(HANDOVER_FRESHNESS_BOUND_MS > 0);
});

test("AC-239: a row is never present when its signal cannot be read, and the readback writes nothing", () => {
  const all = rows({});
  for (const id of QUALITY_ROW_IDS) assert.equal(all[id].status, "unknown", id);
});

// C73 S5a (Claude greenfield 2026-11-30, 070_15; AC-264 closest, PRD and Spec unchanged): the three report-only gaps (briefed test-first without attested RED, a stage-0 commit without a test, the README skeleton) stay
// report-only, and the acceptance names them in one line where the human decides.
test("C73 S5a: the report-only quality gaps become ONE 'signing accepts' line, each named once; no gap, no line", async () => {
  const mod = await import("./close-quality-readback.mjs");
  assert.equal(typeof mod.acceptanceQualityGaps, "function", "acceptanceQualityGaps is exported");
  assert.equal(mod.acceptanceQualityGaps({}), null);
  assert.equal(mod.acceptanceQualityGaps({ missingRed: [], stageZeroWithoutTest: [], readmeSkeleton: false }), null);
  const two = mod.acceptanceQualityGaps({ missingRed: ["slice-essen", "vertical-einkauf"], readmeSkeleton: true });
  assert.equal(two.line, "signing accepts: 2 slices without RED (slice-essen, vertical-einkauf); README skeleton");
  assert.deepEqual(two.items, ["2 slices without RED (slice-essen, vertical-einkauf)", "README skeleton"]);
  const all = mod.acceptanceQualityGaps({ missingRed: ["slice-essen"], stageZeroWithoutTest: ["abc123456789", "def123456789"], readmeSkeleton: true });
  assert.equal(all.line, "signing accepts: 1 slice without RED (slice-essen); 2 stage-0 commits without a test (abc123456789, def123456789); README skeleton");
  const long = mod.acceptanceQualityGaps({ missingRed: ["a", "b", "c", "d", "e"] });
  assert.equal(long.line, "signing accepts: 5 slices without RED (a, b, c, ...)", "a long list is cut after three names, never the count");
});

test("C73 S5a: readmeSkeletonOpen is true only while the README still carries the onboarding skeleton; no README or an unreadable one says nothing", async () => {
  const mod = await import("./close-quality-readback.mjs");
  assert.equal(typeof mod.readmeSkeletonOpen, "function", "readmeSkeletonOpen is exported");
  const readers = (text) => ({ exists: (path) => path === "README.md" && text !== null, readBytes: () => { if (text === undefined) throw new Error("unreadable"); return Buffer.from(text ?? ""); } });
  assert.equal(mod.readmeSkeletonOpen(readers("# App\n\nNot filled yet.\n")), true);
  assert.equal(mod.readmeSkeletonOpen(readers("# App\n\nRun `npm start`; test with `npm test`.\n")), false);
  assert.equal(mod.readmeSkeletonOpen(readers(null)), false, "no README: not applicable, no gap");
  assert.equal(mod.readmeSkeletonOpen(readers(undefined)), false, "unreadable: unknown is never reported as a gap");
  assert.equal(rows(full())["readme-filled"].status, "not-applicable", "the readback row itself is unchanged (full() has no README)");
  assert.equal(rows(full({ exists: (path) => path === "README.md", readBytes: () => Buffer.from("Not filled yet.") }))["readme-filled"].status, "missing", "and still says missing for the skeleton");
});

// C73 S5c (Claude greenfield 2026-11-30; AC-264 closest accepted criterion, PRD and Spec unchanged): the consumer readback said 'documented/implicit, no enforced mechanism'; the reference states in ONE line what the boundary enforces and what it does not. Text only.
test("C73 S5c (3): the happy-path reference states in one line what the observation boundary enforces and what it does not, and says the consumer's not-applicable is no mechanism", async () => {
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(new URL("../skills/pipeline-start/references/happy-path.md", import.meta.url), "utf8");
  const found = text.split("\n").filter((line) => line.startsWith("Observation boundary, in one line:"));
  assert.equal(found.length, 1, "exactly one such line");
  const line = found[0];
  assert.match(line, /enforced: the tool-call guard/u, "what is enforced");
  assert.match(line, /not enforced: .*process-level reads/u, "what is not");
  assert.match(line, /OS isolation/u);
  assert.match(line, /observationGovernance `not-applicable`/u, "a consumer reads not-applicable");
  assert.match(line, /no mechanism is installed/u, "and that is no enforced mechanism");
  assert.equal(text.indexOf("| Observation boundary |") < text.indexOf(line), true, "the line follows the table row it summarises");
});

test("AC-239 audit index: paths with sha256 only where the file exists", () => {
  const bytes = { "specs/feature/prd.md": "p", [SEC]: "s" };
  const index = buildAuditIndex({
    featureId: FEATURE, prdPath: "specs/feature/prd.md", specPath: "specs/feature/spec.md", rows: [],
    readers: { exists: (p) => p in bytes, readBytes: (p) => Buffer.from(bytes[p]), listDir: () => [] },
  });
  const by = Object.fromEntries(index.entries.map((e) => [e.id, e]));
  assert.equal(by.prd.sha256, createHash("sha256").update("p").digest("hex"));
  assert.equal(by.spec.sha256, null);
  assert.equal(by["security-scan-evidence"].path, SEC);
  for (const id of ["prd", "spec", "plan", "verify-evidence", "critic-reports", "security-scan-evidence", "fitness-evidence", "push-threat-model"]) assert.ok(by[id], id);
  assert.deepEqual(index.qualityRows, []);
});

test("PO E2-A: acceptanceQualityGaps and browserVerifierUnobservedForFeature surface BROWSER-VERIFIER-UNOBSERVED only for web/UI features without a report", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const mod = await import("./close-quality-readback.mjs");
  const closeMsgs = await import("./finish-feature-close-messages.mjs");

  assert.equal(mod.acceptanceQualityGaps({ browserVerifierUnobserved: false }), null);
  const gapOnly = mod.acceptanceQualityGaps({ browserVerifierUnobserved: true });
  assert.deepEqual(gapOnly.items, [
    "browser-verifier not run for web/UI files (BROWSER-VERIFIER-UNOBSERVED; dispatch pipeline-core:browser-verifier from templates/prompts/browser-verifier.md)",
  ]);
  assert.match(gapOnly.line, /^signing accepts: browser-verifier not run for web\/UI files \(BROWSER-VERIFIER-UNOBSERVED/u);

  assert.equal(typeof closeMsgs.browserVerifierUnobservedForFeature, "function");

  const makeRepo = (filesByCommit) => {
    const root = mkdtempSync(join(tmpdir(), "e2a-ui-"));
    const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git(["init", "-q"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.invalid"]);
    for (const [msg, files] of filesByCommit) {
      for (const [rel, content] of Object.entries(files)) {
        mkdirSync(join(root, rel, ".."), { recursive: true });
        writeFileSync(join(root, rel), content);
      }
      git(["add", "."]);
      git(["commit", "-q", "-m", msg]);
    }
    const runner = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: "utf8" });
    return { root, runner, cleanup: () => rmSync(root, { recursive: true, force: true }) };
  };

  // (a) UI feature without browser-verifier report -> unobserved = true
  const uiMissing = makeRepo([
    ["init", { "README.md": "ok\n" }],
    ["feat: start ui-feat", { "specs/ui-feat/spec.md": "# Spec\n", "src/App.tsx": "export const App = () => null;\n" }],
  ]);
  try {
    assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: uiMissing.root, featureId: "ui-feat", runner: uiMissing.runner }), true);
    const closedGaps = closeMsgs.closeQualityGaps({ root: uiMissing.root, featureId: "ui-feat", runner: uiMissing.runner });
    assert.ok(closedGaps.items.some((item) => item.includes("BROWSER-VERIFIER-UNOBSERVED")));
    assert.equal(closeMsgs.qualityGapsOf({ root: uiMissing.root, stageZero: null, testFirst: null }), null, "qualityGapsOf defaults browserVerifierUnobserved to false");
  } finally { uiMissing.cleanup(); }

  // (b) UI feature with specs/<feature>/evidence/browser-verifier-report.md or evidence/browser-verifier.md -> false
  for (const reportPath of ["specs/ui-feat/evidence/browser-verifier-report.md", "evidence/browser-verifier.md"]) {
    const uiWithReport = makeRepo([
      ["init", { "README.md": "ok\n" }],
      ["feat: ui with report", { "specs/ui-feat/spec.md": "# Spec\n", "public/index.html": "<html/>", [reportPath]: "# Report\n" }],
    ]);
    try {
      assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: uiWithReport.root, featureId: "ui-feat", runner: uiWithReport.runner }), false, reportPath);
    } finally { uiWithReport.cleanup(); }
  }

  // (c) Non-UI feature (and UI files under excluded dirs only) -> false
  const nonUi = makeRepo([
    ["init", { "README.md": "ok\n" }],
    ["feat: non-ui", { "specs/api-feat/spec.md": "# Spec\n", "src/index.mjs": "export {};\n", "docs/demo.html": "<html/>", "tests/App.tsx": "export {};\n", "src/__tests__/Btn.jsx": "export {};\n" }],
  ]);
  try {
    assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: nonUi.root, featureId: "api-feat", runner: nonUi.runner }), false);
    assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: nonUi.root, featureId: "api-feat", runner: () => { throw new Error("boom"); } }), false, "fails open to false");
  } finally { nonUi.cleanup(); }
});

test("C89-4a (AC-264): unexecuted/unavailable or empty browser-verifier reports keep browserVerifierUnobservedForFeature true; executed reports return false", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const closeMsgs = await import("./finish-feature-close-messages.mjs");

  const makeUiRepo = (files) => {
    const root = mkdtempSync(join(tmpdir(), "c89-4a-ui-"));
    const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git(["init", "-q"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.invalid"]);
    for (const [rel, content] of Object.entries({ "README.md": "ok\n", ...files })) {
      mkdirSync(join(root, rel, ".."), { recursive: true });
      writeFileSync(join(root, rel), content);
    }
    git(["add", "."]);
    git(["commit", "-q", "-m", "feat: ui change"]);
    const runner = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: "utf8" });
    return { root, runner, cleanup: () => rmSync(root, { recursive: true, force: true }) };
  };

  for (const [label, body] of [
    ["status-unavailable", "# Browser Verification\nStatus: UNAVAILABLE\nNo headless browser installed.\n"],
    ["browser-check-unavailable", "# Browser Verification\nBrowser check: UNAVAILABLE\n"],
    ["result-not-executed", "# Browser Verification\nResult: NOT EXECUTED\n"],
    ["prose-not-executed", "# Browser Verification\nNOT EXECUTED because chromium is missing.\n"],
    ["empty-file", ""],
    ["whitespace-only", "   \n  \n"],
  ]) {
    const repo = makeUiRepo({ "specs/ui-feat/spec.md": "# Spec\n", "src/App.tsx": "export const App = () => null;\n", "evidence/browser-verification.md": body });
    try {
      assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: repo.root, featureId: "ui-feat", runner: repo.runner }), true, `${label} must remain unobserved`);
    } finally { repo.cleanup(); }
  }

  for (const [label, body] of [
    ["status-pass", "# Browser Verification\nStatus: PASS\nRendered main view cleanly.\n"],
    ["status-fail", "# Browser Verification\nStatus: FAIL\nHeader overlaps button at 375px.\n"],
    ["plain-observations", "# Browser Verification\nOpened http://127.0.0.1:3000 and clicked Submit.\n"],
  ]) {
    const repo = makeUiRepo({ "specs/ui-feat/spec.md": "# Spec\n", "src/App.tsx": "export const App = () => null;\n", "evidence/browser-verification.md": body });
    try {
      assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: repo.root, featureId: "ui-feat", runner: repo.runner }), false, `${label} counts as executed`);
    } finally { repo.cleanup(); }
  }

  // An unexecuted report beside a later executed report still resolves to false.
  const mixed = makeUiRepo({
    "specs/ui-feat/spec.md": "# Spec\n",
    "src/App.tsx": "export const App = () => null;\n",
    "evidence/browser-verification.md": "# Attempt 1\nStatus: UNAVAILABLE\n",
    "specs/ui-feat/evidence/browser-verifier-report.md": "# Attempt 2\nStatus: PASS\nVerified main flow.\n",
  });
  try {
    assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: mixed.root, featureId: "ui-feat", runner: mixed.runner }), false, "executed report alongside unexecuted report clears gap");
  } finally { mixed.cleanup(); }
});

test("C99-A: renderAuditBundleQualitySection discovers non-default browser report filenames, falls back to evidence/, and renders Critic round independence while preserving empty return", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { renderAuditBundleQualitySection } = await import("./close-quality-readback.mjs");
  const root = mkdtempSync(join(tmpdir(), "c99-a-cqr-"));
  try {
    const pkt = "a".repeat(32);
    // Preserves empty return when no snapshot, browser report, gaps, or readable receipt exist.
    assert.equal(
      renderAuditBundleQualitySection({
        root,
        featureId: "feat-empty",
        manifest: { evidence: { items: [{ item: `critic-report:${pkt}`, status: "carried", code: null }] } },
      }),
      "",
      "returns empty string when no snapshot, browser report, gaps, or readable critic receipts exist",
    );

    // 1. Discovers non-default browser report filename in specs/<id>/evidence/ and reads sibling Critic receipt.json.
    const f1 = "feat-c99-1";
    mkdirSync(join(root, "specs", f1, "evidence", "critic", pkt), { recursive: true });
    writeFileSync(join(root, "specs", f1, "evidence", "browser-check-smoke.md"), "# Browser Smoke\nStatus: PASS\n");
    writeFileSync(
      join(root, "specs", f1, "evidence", "critic", pkt, "receipt.json"),
      JSON.stringify({ schema: "pipeline.session-critic-receipt.v1", independence: "source-issued-origin", freshContext: true, historyInherited: false }),
    );
    const sec1 = renderAuditBundleQualitySection({
      root,
      featureId: f1,
      manifest: { evidence: { items: [{ item: `critic-report:${pkt}`, status: "carried", code: null }] } },
    });
    assert.ok(sec1.includes(`specs/${f1}/evidence/browser-check-smoke.md`), `expected non-default browser report path, got:\n${sec1}`);
    assert.match(sec1, /### Critic round independence/u);
    assert.match(sec1, new RegExp(`\\|\\s*${pkt}\\s*\\|\\s*source-issued-origin\\s*\\|\\s*true\\s*\\|\\s*false\\s*\\|`, "u"));

    // 2. Falls back to root evidence/ when specs/<id>/evidence/ has no browser report.
    const f2 = "feat-c99-2";
    mkdirSync(join(root, "specs", f2, "evidence"), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence", "browser-verification.md"), "# Root Browser Report\nStatus: PASS\n");
    const sec2 = renderAuditBundleQualitySection({ root, featureId: f2, manifest: null });
    assert.ok(sec2.includes("evidence/browser-verification.md"), `expected fallback to root evidence/, got:\n${sec2}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C101-B (3): criticStatus skipped-mini-low-risk / waived-by-po-mini marks critic-report-file not-applicable when no report exists and omits it from openGaps", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { renderAuditBundleQualitySection, writeTrackedCloseEvidenceSnapshot } = await import("./close-quality-readback.mjs");

  for (const status of ["skipped-mini-low-risk", "waived-by-po-mini"]) {
    const row = closeQualityReadback({ root: "<root>", featureId: FEATURE, criticStatus: status, readers: full({ listDir: (p) => (p === "docs/adr" ? ["0001-x.md"] : []) }) })
      .find((r) => r.id === "critic-report-file");
    assert.deepEqual(row, { id: "critic-report-file", status: "not-applicable", evidence: status, remedy: null });
  }

  // Passing report on disk still takes precedence over criticStatus.
  const withReport = closeQualityReadback({ root: "<root>", featureId: FEATURE, criticStatus: "skipped-mini-low-risk", readers: full() })
    .find((r) => r.id === "critic-report-file");
  assert.equal(withReport.status, "present");
  assert.equal(withReport.evidence, `${CRITIC_DIR}/pk-1/report.md`);

  // Unknown/null criticStatus with no report stays missing.
  const withoutStatus = closeQualityReadback({ root: "<root>", featureId: FEATURE, criticStatus: null, readers: full({ listDir: (p) => (p === "docs/adr" ? ["0001-x.md"] : []) }) })
    .find((r) => r.id === "critic-report-file");
  assert.equal(withoutStatus.status, "missing");

  const root = mkdtempSync(join(tmpdir(), "c101b-mini-snap-"));
  try {
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence/security-latest.v2.json"), "{}");
    writeFileSync(join(root, "evidence/security-latest.v2.verdict.json"), "{}");
    writeFileSync(join(root, "docs"), "");
  } catch { /* ignore */ }
  try {
    rmSync(join(root, "docs"), { force: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs/state.md"), "# State\n");
    mkdirSync(join(root, "specs/feat-mini"), { recursive: true });
    writeFileSync(join(root, "specs/feat-mini/spec.md"), "# Spec\n");
    writeTrackedCloseEvidenceSnapshot({ root, featureId: "feat-mini", state: { rigorHistory: [] }, handoverPath: "docs/state.md", criticStatus: "skipped-mini-low-risk" });
    const snap = JSON.parse(readFileSync(join(root, "specs/feat-mini/evidence/close-quality-snapshot.json"), "utf8"));
    const criticSnapRow = snap.rows.find((r) => r.id === "critic-report-file");
    assert.deepEqual(criticSnapRow, { id: "critic-report-file", status: "not-applicable", evidence: "skipped-mini-low-risk", remedy: null });
    const section = renderAuditBundleQualitySection({ root, featureId: "feat-mini", manifest: null });
    assert.doesNotMatch(section, /\|\s*quality-row\s*\|\s*critic-report-file\s*\|/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C101-B (4): executed browser smoke JSON/MD supersedes earlier UNAVAILABLE browser-verifier-report.md in close-messages, snapshot, and bundle section", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const closeMsgs = await import("./finish-feature-close-messages.mjs");
  const { renderAuditBundleQualitySection, writeTrackedCloseEvidenceSnapshot } = await import("./close-quality-readback.mjs");

  const makeRepo = (files) => {
    const root = mkdtempSync(join(tmpdir(), "c101b-smoke-"));
    const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git(["init", "-q"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.invalid"]);
    for (const [rel, content] of Object.entries({ "README.md": "ok\n", ...files })) {
      mkdirSync(join(root, rel, ".."), { recursive: true });
      writeFileSync(join(root, rel), content);
    }
    git(["add", "."]);
    git(["commit", "-q", "-m", "feat: ui"]);
    return { root, runner: (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: "utf8" }) };
  };

  // Passing JSON smoke clears BROWSER-VERIFIER-UNOBSERVED even when browser-verifier-report.md is UNAVAILABLE.
  const passRepo = makeRepo({
    "specs/ui-feat/spec.md": "# Spec\n",
    "src/App.tsx": "export const App = () => null;\n",
    "specs/ui-feat/evidence/browser-verifier-report.md": "# Browser Verification\nStatus: UNAVAILABLE\n",
    "evidence/reshare-browser-smoke.json": JSON.stringify({ status: "passed", checks: 3 }),
  });
  try {
    assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: passRepo.root, featureId: "ui-feat", runner: passRepo.runner }), false);
    writeTrackedCloseEvidenceSnapshot({ root: passRepo.root, featureId: "ui-feat", state: {}, handoverPath: "docs/state.md" });
    assert.equal(existsSync(join(passRepo.root, "specs/ui-feat/evidence/reshare-browser-smoke.json")), true, "executed smoke is copied into tracked evidence");
    const section = renderAuditBundleQualitySection({ root: passRepo.root, featureId: "ui-feat", manifest: null });
    assert.ok(section.includes("specs/ui-feat/evidence/reshare-browser-smoke.json"), `expected executed smoke in bundle section, got:\n${section}`);
  } finally { rmSync(passRepo.root, { recursive: true, force: true }); }

  // Negative controls: failed, unavailable, or not-executed JSON smoke must NOT clear the gap.
  for (const badStatus of ["failed", "unavailable", "not-executed", "FAILED"]) {
    const badRepo = makeRepo({
      "specs/ui-feat/spec.md": "# Spec\n",
      "src/App.tsx": "export const App = () => null;\n",
      "evidence/browser-verifier-report.md": "# Browser Verification\nStatus: UNAVAILABLE\n",
      "evidence/reshare-browser-smoke.json": JSON.stringify({ status: badStatus }),
    });
    try {
      assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root: badRepo.root, featureId: "ui-feat", runner: badRepo.runner }), true, `status ${badStatus} must stay unobserved`);
    } finally { rmSync(badRepo.root, { recursive: true, force: true }); }
  }

  // An already-executed tracked browser-verifier-report.md is NOT clobbered.
  const keepRepo = makeRepo({
    "specs/ui-feat/spec.md": "# Spec\n",
    "specs/ui-feat/evidence/browser-verifier-report.md": "# Executed\nStatus: PASS\n",
    "evidence/reshare-browser-smoke.json": JSON.stringify({ status: "passed" }),
  });
  try {
    writeTrackedCloseEvidenceSnapshot({ root: keepRepo.root, featureId: "ui-feat", state: {}, handoverPath: "docs/state.md" });
    assert.equal(readFileSync(join(keepRepo.root, "specs/ui-feat/evidence/browser-verifier-report.md"), "utf8"), "# Executed\nStatus: PASS\n");
    assert.equal(existsSync(join(keepRepo.root, "specs/ui-feat/evidence/reshare-browser-smoke.json")), false);
  } finally { rmSync(keepRepo.root, { recursive: true, force: true }); }
});

test("C101-F (AC-264): writeMiniAuditBundleReadme emits lightweight README for mini low-risk/waived closes, refuses invalid status, and never overwrites manifest.json", async () => {
  const { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { writeMiniAuditBundleReadme } = await import("./close-quality-readback.mjs");

  assert.equal(typeof writeMiniAuditBundleReadme, "function");

  const commit = "a".repeat(40);
  const featureId = "mini-demo";
  const root = mkdtempSync(join(tmpdir(), "c101f-mini-readme-"));
  try {
    mkdirSync(join(root, `specs/${featureId}/evidence`), { recursive: true });
    mkdirSync(join(root, "evidence"), { recursive: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, `specs/${featureId}/prd_${featureId}.md`), "# PRD\n");
    writeFileSync(join(root, `specs/${featureId}/spec.md`), "# Spec\n");
    writeFileSync(join(root, `specs/${featureId}/result.md`), "# Result\n");
    writeFileSync(join(root, `specs/${featureId}/evidence/close-quality-snapshot.json`), "{}\n");
    writeFileSync(join(root, `specs/${featureId}/evidence/mini-plan-approval-002.json`), "{}\n");
    writeFileSync(join(root, `specs/${featureId}/evidence/mini-plan-approval-001.json`), "{}\n");
    writeFileSync(join(root, "evidence/security-latest.v2.verdict.json"), "{}\n");
    writeFileSync(join(root, "docs/state.md"), "# State\n");

    // (a) skipped-mini-low-risk and waived-by-po-mini
    for (const status of ["skipped-mini-low-risk", "waived-by-po-mini"]) {
      const subCommit = status === "skipped-mini-low-risk" ? commit : "b".repeat(40);
      const res = writeMiniAuditBundleReadme({
        root,
        featureId,
        candidateCommit: subCommit,
        criticStatus: status,
        handoverPath: "docs/state.md",
        architectureImpact: "no-architecture-impact",
      });
      const expectedRel = `audit-bundles/${featureId}/${subCommit}/README.md`;
      assert.deepEqual(res, { path: expectedRel });
      const bundleDir = join(root, `audit-bundles/${featureId}/${subCommit}`);
      assert.equal(existsSync(join(bundleDir, "manifest.json")), false);
      assert.equal(existsSync(join(bundleDir, "run-audit-manifest.json")), false);

      const md = readFileSync(join(root, expectedRel), "utf8");
      assert.match(md, new RegExp(`^# Mini Close Summary: ${featureId}`, "mu"));
      assert.ok(md.includes(subCommit));
      assert.ok(md.includes(status));
      assert.ok(md.includes("no-architecture-impact"));
      assert.ok(md.includes("## Tracked Evidence & References"));
      assert.ok(md.includes("## Scope Note"));
      assert.ok(md.includes(`specs/${featureId}/prd_${featureId}.md`));
      assert.ok(md.includes(`specs/${featureId}/spec.md`));
      assert.ok(md.includes(`specs/${featureId}/result.md`));
      assert.ok(md.includes(`specs/${featureId}/evidence/close-quality-snapshot.json`));
      assert.ok(md.includes("evidence/security-latest.v2.verdict.json"));
      assert.ok(md.includes("docs/state.md"));
      const idx1 = md.indexOf(`specs/${featureId}/evidence/mini-plan-approval-001.json`);
      const idx2 = md.indexOf(`specs/${featureId}/evidence/mini-plan-approval-002.json`);
      assert.ok(idx1 !== -1 && idx2 !== -1 && idx1 < idx2, "mini-plan-approval files must be listed sorted deterministically");
      assert.doesNotMatch(md, /\/(?:home|Users|tmp|var)\//u);
    }

    // (b) negative control: refuses/returns null when criticStatus is null or unknown, or invalid featureId/commit
    assert.equal(writeMiniAuditBundleReadme({ root, featureId, candidateCommit: commit, criticStatus: null }), null);
    assert.equal(writeMiniAuditBundleReadme({ root, featureId, candidateCommit: commit, criticStatus: "reviewed" }), null);
    assert.equal(writeMiniAuditBundleReadme({ root, featureId: "../bad", candidateCommit: commit, criticStatus: "skipped-mini-low-risk" }), null);
    assert.equal(writeMiniAuditBundleReadme({ root, featureId, candidateCommit: "not-hex", criticStatus: "skipped-mini-low-risk" }), null);

    // (c) negative control: never overwrites when manifest.json already exists
    const sealedCommit = "c".repeat(40);
    const sealedDir = join(root, `audit-bundles/${featureId}/${sealedCommit}`);
    mkdirSync(sealedDir, { recursive: true });
    writeFileSync(join(sealedDir, "manifest.json"), "{\"schema\":\"pipeline.audit-bundle.v1\"}\n");
    writeFileSync(join(sealedDir, "README.md"), "# Cryptographic Bundle\n");
    assert.equal(writeMiniAuditBundleReadme({ root, featureId, candidateCommit: sealedCommit, criticStatus: "skipped-mini-low-risk" }), null);
    assert.equal(readFileSync(join(sealedDir, "README.md"), "utf8"), "# Cryptographic Bundle\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C102-W1 (AC-264): Critic receipt reads nested receipt.session freshContext/historyInherited and distinguishes UNAVAILABLE sandbox browser-verifier from supplementary host startedNote", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { isExecutedBrowserReport, renderAuditBundleQualitySection, writeMiniAuditBundleReadme, writeTrackedCloseEvidenceSnapshot } = await import("./close-quality-readback.mjs");

  const root = mkdtempSync(join(tmpdir(), "c102-w1-cqr-"));
  try {
    // 1. Nested receipt.session.{freshContext, historyInherited} readback (Claude M4a)
    const f1 = "feat-critic-nested";
    const pkt1 = "a".repeat(32);
    const pkt2 = "b".repeat(32);
    mkdirSync(join(root, "specs", f1, "evidence", "critic", pkt1), { recursive: true });
    mkdirSync(join(root, "specs", f1, "evidence", "critic", pkt2), { recursive: true });
    writeFileSync(join(root, "specs", f1, "evidence", "critic", pkt1, "receipt.json"), JSON.stringify({
      schema: "pipeline.session-critic-receipt.v1",
      independence: "source-issued-origin",
      session: { sessionId: "s1", freshContext: true, historyInherited: false },
    }));
    writeFileSync(join(root, "specs", f1, "evidence", "critic", pkt2, "receipt.json"), JSON.stringify({
      schema: "pipeline.session-critic-receipt.v1",
      independence: "caller-authored-fallback",
      session: { sessionId: "s2", freshContext: false, historyInherited: true },
    }));
    const secCritic = renderAuditBundleQualitySection({
      root,
      featureId: f1,
      manifest: {
        evidence: {
          items: [
            { item: `critic-report:${pkt1}`, status: "carried", code: null },
            { item: `critic-report:${pkt2}`, status: "carried", code: null },
          ],
        },
      },
    });
    assert.match(secCritic, new RegExp(`\\|\\s*${pkt1}\\s*\\|\\s*source-issued-origin\\s*\\|\\s*true\\s*\\|\\s*false\\s*\\|`, "u"));
    assert.match(secCritic, new RegExp(`\\|\\s*${pkt2}\\s*\\|\\s*caller-authored-fallback\\s*\\|\\s*false\\s*\\|\\s*true\\s*\\|`, "u"));

    // 2. Sandbox UNAVAILABLE browser report + acceptance-signature-request.json startedNote (Codex P2)
    const f2 = "feat-browser-unavail";
    mkdirSync(join(root, "specs", f2, "evidence"), { recursive: true });
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs/state.md"), "# State\n");
    writeFileSync(join(root, "specs", f2, "spec.md"), "# Spec\n");
    const unavailPath = join(root, "specs", f2, "evidence", "browser-verifier-report.md");
    writeFileSync(unavailPath, "# Browser Verifier Report\n\nStatus: UNAVAILABLE\n- Detail: Chromium snap launch failed (read-only sandbox)\n");
    assert.equal(isExecutedBrowserReport(unavailPath), false, "UNAVAILABLE report must never become executed");
    writeFileSync(join(root, "specs", f2, "evidence", "acceptance-signature-request.json"), JSON.stringify({
      schema: "pipeline.feature-acceptance-request.v1",
      startedNote: "Host smoke: opened localhost:3000 in Chromium from /home/alice/dev and verified login form renders.",
    }));

    writeTrackedCloseEvidenceSnapshot({ root, featureId: f2, state: {}, handoverPath: "docs/state.md" });
    const snap = JSON.parse(readFileSync(join(root, "specs", f2, "evidence", "close-quality-snapshot.json"), "utf8"));
    assert.equal(snap.sandboxVerifierStatus, "unavailable");
    assert.match(snap.sandboxVerifierReason, /Chromium snap launch failed/u);
    assert.equal(typeof snap.supplementaryHostNote, "string");
    assert.ok(snap.supplementaryHostNote.includes("supplementary-host-smoke (not independent sandbox verifier; real-device checks stay open)"));
    assert.ok(snap.supplementaryHostNote.includes("Host smoke: opened localhost:3000"));
    assert.equal(snap.supplementaryHostNote.includes("/home/alice/dev"), false, "private paths must be redacted");

    const secUnavail = renderAuditBundleQualitySection({ root, featureId: f2, manifest: null });
    assert.match(secUnavail, /unavailable/u);
    assert.match(secUnavail, /Chromium snap launch failed/u);
    assert.ok(secUnavail.includes("supplementary-host-smoke (not independent sandbox verifier; real-device checks stay open)"));
    assert.ok(secUnavail.includes("Host smoke: opened localhost:3000"));
    assert.equal(secUnavail.includes("/home/alice/dev"), false);
    assert.doesNotMatch(secUnavail, /\|\s*Browser verifier report\s*\|[^\n]*\bPASS\b/u);

    // 3. acceptance.md fallback for startedNote + mini README rendering
    const f3 = "feat-mini-unavail";
    mkdirSync(join(root, "specs", f3, "evidence"), { recursive: true });
    writeFileSync(join(root, "specs", f3, "spec.md"), "# Spec\n");
    writeFileSync(join(root, "specs", f3, "evidence", "browser-verifier-report.md"), "# Browser Verification\nStatus: UNAVAILABLE\nReason: No display server available\n");
    writeFileSync(join(root, "specs", f3, "acceptance.md"), "# Acceptance\n\n- Started note: Ran host curl + Playwright smoke on port 4173\n");
    writeTrackedCloseEvidenceSnapshot({ root, featureId: f3, state: {}, handoverPath: "docs/state.md", criticStatus: "skipped-mini-low-risk" });
    const snap3 = JSON.parse(readFileSync(join(root, "specs", f3, "evidence", "close-quality-snapshot.json"), "utf8"));
    assert.equal(snap3.sandboxVerifierStatus, "unavailable");
    assert.match(snap3.sandboxVerifierReason, /No display server available/u);
    assert.ok(snap3.supplementaryHostNote.includes("supplementary-host-smoke (not independent sandbox verifier; real-device checks stay open)"));
    assert.ok(snap3.supplementaryHostNote.includes("Ran host curl + Playwright smoke on port 4173"));

    const miniRes = writeMiniAuditBundleReadme({
      root,
      featureId: f3,
      candidateCommit: "d".repeat(40),
      criticStatus: "skipped-mini-low-risk",
      handoverPath: "docs/state.md",
      architectureImpact: "no-architecture-impact",
    });
    const miniMd = readFileSync(join(root, miniRes.path), "utf8");
    assert.match(miniMd, /unavailable/u);
    assert.match(miniMd, /No display server available/u);
    assert.ok(miniMd.includes("supplementary-host-smoke (not independent sandbox verifier; real-device checks stay open)"));
    assert.ok(miniMd.includes("Ran host curl + Playwright smoke on port 4173"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C102-W2 (1,2): multi-feature stale browser report does not clear or copy to feature 2, browserVerifyGapStop gates ready capability, and snapshot populates handover-freshness + mini profile", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const closeMsgs = await import("./finish-feature-close-messages.mjs");
  const { renderAuditBundleQualitySection, writeTrackedCloseEvidenceSnapshot } = await import("./close-quality-readback.mjs");

  const root = mkdtempSync(join(tmpdir(), "c102-w2-cqr-"));
  try {
    const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git(["init", "-q"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.invalid"]);
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(join(root, "docs/state.md"), "# State\n");
    mkdirSync(join(root, "specs/feat-one/evidence"), { recursive: true });
    writeFileSync(join(root, "specs/feat-one/spec.md"), "# Spec 1\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/one.tsx"), "export const One = () => null;\n");
    mkdirSync(join(root, "evidence"), { recursive: true });
    writeFileSync(join(root, "evidence/browser-verifier-report.md"), "# Browser Verification\nFeature: feat-one\nStatus: PASS\n");
    git(["add", "."]);
    git(["commit", "-q", "-m", "feat: close feat-one"]);

    // Feature 2 touches .css only and has NO feature-2 browser report -> stale evidence/browser-verifier-report.md must NOT clear it!
    mkdirSync(join(root, "specs/feat-two"), { recursive: true });
    writeFileSync(join(root, "specs/feat-two/spec.md"), "# Spec 2\n");
    writeFileSync(join(root, "src/two.css"), "body { color: red; }\n");
    git(["add", "."]);
    git(["commit", "-q", "-m", "feat: start feat-two"]);
    const runner = (cmd, args) => spawnSync(cmd, args, { cwd: root, encoding: "utf8" });

    assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root, featureId: "feat-two", runner }), true);

    const stopReady = closeMsgs.browserVerifyGapStop({
      root,
      featureId: "feat-two",
      runner,
      openChecks: [],
      browserOpen: { browserProduct: true, browserCapabilityState: "ready" },
      rerunCommand: "finish-feature --one-shot",
    });
    assert.ok(stopReady !== null && stopReady.code === "ONESHOT-BROWSER-VERIFY-UNACCOUNTED");
    assert.ok(stopReady.repair.includes("specs/feat-two/evidence/browser-verifier-report.md"));

    const stopNotReady = closeMsgs.browserVerifyGapStop({
      root,
      featureId: "feat-two",
      runner,
      openChecks: [],
      browserOpen: { browserProduct: true, browserCapabilityState: "unavailable" },
      rerunCommand: "finish-feature --one-shot",
    });
    assert.equal(stopNotReady, null);

    // Snapshot with closedFeatures: [feat-one] must NOT copy stale evidence/browser-verifier-report.md into specs/feat-two/evidence/
    const snapRes = writeTrackedCloseEvidenceSnapshot({
      root,
      featureId: "feat-two",
      state: { closedFeatures: [{ id: "feat-one" }], planSubmission: { profile: "mini" }, rigorHistory: [] },
      handoverPath: "docs/state.md",
      criticStatus: "skipped-mini-low-risk",
    });
    assert.equal(snapRes.browserReportPath, null);
    assert.equal(existsSync(join(root, "specs/feat-two/evidence/browser-verifier-report.md")), false);

    const snap = JSON.parse(readFileSync(join(root, "specs/feat-two/evidence/close-quality-snapshot.json"), "utf8"));
    const handoverRow = snap.rows.find((r) => r.id === "handover-freshness");
    assert.equal(handoverRow.status, "present");
    assert.equal(handoverRow.evidence, "docs/state.md");
    assert.equal(snap.profile, "mini");
    assert.equal(snap.profileNote, "mini profile permits direct implementation; test-first is advisory");

    const section = renderAuditBundleQualitySection({ root, featureId: "feat-two", manifest: null });
    assert.match(section, /mini/u);
    assert.match(section, /test-first is advisory/u);

    // Feature-scoped report under evidence/ naming feat-two DOES clear it and IS copied.
    writeFileSync(join(root, "evidence/browser-verifier-report.md"), "# Browser Verification\nFeature: feat-two\nStatus: PASS\n");
    assert.equal(closeMsgs.browserVerifierUnobservedForFeature({ root, featureId: "feat-two", runner }), false);
    const snapRes2 = writeTrackedCloseEvidenceSnapshot({
      root,
      featureId: "feat-two",
      state: { closedFeatures: [{ id: "feat-one" }], planSubmission: { profile: "mini" }, rigorHistory: [] },
      handoverPath: "docs/state.md",
      criticStatus: "skipped-mini-low-risk",
    });
    assert.equal(snapRes2.browserReportPath, "specs/feat-two/evidence/browser-verifier-report.md");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C112 (AGY111-2/AGY111-3/AGY111-8): extraRigorEntries populates pre-close fitness, appendCloseTelemetryRow writes per-feature deltas, and mini stage-0 refactor skips false warning", async () => {
  const { execFileSync, spawnSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { appendCloseTelemetryRow, stageZeroCommitsWithoutTest } = await import("./finish-feature-close-messages.mjs");
  const { writeTrackedCloseEvidenceSnapshot } = await import("./close-quality-readback.mjs");
  const root = mkdtempSync(join(tmpdir(), "c112-w2-close-"));
  try {
    mkdirSync(join(root, "specs/feat-a/evidence"), { recursive: true });
    mkdirSync(join(root, "telemetry"), { recursive: true });
    writeFileSync(join(root, "specs/feat-a/spec.md"), "# Spec\n");
    writeTrackedCloseEvidenceSnapshot({ root, featureId: "feat-a", state: { rigorHistory: [] }, extraRigorEntries: [{ body: { featureId: "feat-a", observedAt: "2026-12-15T00:00:00.000Z", candidate: { commit: "a".repeat(40), tree: "b".repeat(40) }, fitnessProjection: { outcomes: [{ classId: 1, propertyId: "p1", outcome: "pass" }] } } }] });
    const snap = JSON.parse(readFileSync(join(root, "specs/feat-a/evidence/close-quality-snapshot.json"), "utf8"));
    assert.equal(snap.rows.find((r) => r.id === "architecture-fitness")?.status, "present");
    writeFileSync(join(root, "telemetry/costs.md"), "| Date | Feature | Profile | Phase | Notes | Tokens | Cost | Currency | Remark |\n|---|---|---|---|---|---|---|---|---|\n");
    appendCloseTelemetryRow({ root, featureId: "feat-1", profile: "feature", telemetryRun: { tokens: { input: 100, output: 50, cacheWrite: 10, cacheRead: 20 } }, date: "2026-12-15" });
    appendCloseTelemetryRow({ root, featureId: "feat-2", profile: "mini", telemetryRun: { tokens: { input: 140, output: 75, cacheWrite: 15, cacheRead: 30 } }, date: "2026-12-15" });
    appendCloseTelemetryRow({ root, featureId: "feat-3", profile: "mini", telemetryRun: { tokens: { input: 50, output: 10, cacheWrite: 0, cacheRead: 0 } }, date: "2026-12-15" });
    const costs = readFileSync(join(root, "telemetry/costs.md"), "utf8");
    assert.match(costs, /\| feat-1 \| feature \| - \| close \(reviewed\) \| in 100 \/ out 50 \/ cache-write 10 \/ cache-read 20 \| - \| - \| auto-recorded at local close \|/u);
    assert.match(costs, /\| feat-2 \| mini \| - \| close \(reviewed\) \| in 40 \/ out 25 \/ cache-write 5 \/ cache-read 10 \| - \| - \| delta since prior close; auto-recorded at local close \|/u);
    assert.match(costs, /\| feat-3 \| mini \| - \| close \(reviewed\) \| in 50 \/ out 10 \/ cache-write 0 \/ cache-read 0 \| - \| - \| cumulative; auto-recorded at local close \|/u);
    // C114 P0-B: Antigravity/Gemini rows with cacheWrite: null ("n/a") still compute per-feature deltas across features.
    writeFileSync(join(root, "telemetry/costs.md"), "| Date | Feature | Profile | Phase | Notes | Tokens | Cost | Currency | Remark |\n|---|---|---|---|---|---|---|---|---|\n");
    appendCloseTelemetryRow({ root, featureId: "agy-1", profile: "feature", telemetryRun: { tokens: { input: 1000, output: 200, cacheWrite: null, cacheRead: 800 } }, date: "2026-12-16" });
    appendCloseTelemetryRow({ root, featureId: "agy-2", profile: "mini", telemetryRun: { tokens: { input: 1120, output: 240, cacheWrite: null, cacheRead: 950 } }, date: "2026-12-16" });
    appendCloseTelemetryRow({ root, featureId: "agy-3", profile: "mini", telemetryRun: { tokens: { input: 50, output: 10, cacheWrite: null, cacheRead: 20 } }, date: "2026-12-16" });
    const agyCosts = readFileSync(join(root, "telemetry/costs.md"), "utf8");
    assert.match(agyCosts, /\| agy-1 \| feature \| - \| close \(reviewed\) \| in 1000 \/ out 200 \/ cache-write n\/a \/ cache-read 800 \| - \| - \| auto-recorded at local close \|/u);
    assert.match(agyCosts, /\| agy-2 \| mini \| - \| close \(reviewed\) \| in 120 \/ out 40 \/ cache-write n\/a \/ cache-read 150 \| - \| - \| delta since prior close; auto-recorded at local close \|/u);
    assert.match(agyCosts, /\| agy-3 \| mini \| - \| close \(reviewed\) \| in 50 \/ out 10 \/ cache-write n\/a \/ cache-read 20 \| - \| - \| cumulative; auto-recorded at local close \|/u);
    const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git(["init", "-q"]); git(["config", "user.name", "T"]); git(["config", "user.email", "t@e.invalid"]);
    git(["add", "specs/feat-a/spec.md"]); git(["commit", "-qm", "docs: spec"]);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.mjs"), "export const a = 1;\n"); writeFileSync(join(root, "src/a.test.mjs"), "// t\n");
    git(["add", "src/a.mjs", "src/a.test.mjs"]); git(["commit", "-qm", "feat: a\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)"]);
    writeFileSync(join(root, "src/a.mjs"), "export const a = 2;\n");
    git(["add", "src/a.mjs"]); git(["commit", "-qm", "refactor: a\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)"]);
    const runner = (exe, args) => spawnSync(exe, args, { cwd: root, encoding: "utf8" });
    assert.equal(stageZeroCommitsWithoutTest({ root, featureId: "feat-a", runner, profile: "mini" }), null);
    assert.equal(stageZeroCommitsWithoutTest({ root, featureId: "feat-a", runner, profile: "feature" })?.status, "listed");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C114 P1-D/P1-C: static-fallback browser depth and Critic forwardedIntent host context caveat surface in Open gaps and mini README", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { renderAuditBundleQualitySection, writeMiniAuditBundleReadme, writeTrackedCloseEvidenceSnapshot } = await import("./close-quality-readback.mjs");
  const root = mkdtempSync(join(tmpdir(), "c114-p1d-depth-"));
  try {
    const pkt = "a".repeat(32);
    mkdirSync(join(root, `specs/feat-ui/evidence/critic/${pkt}`), { recursive: true });
    writeFileSync(join(root, "specs/feat-ui/spec.md"), "# Spec\n");
    writeFileSync(join(root, "specs/feat-ui/evidence/browser-verifier-report.md"), "# Browser\nStatus: PASS\nRan via system-browser headless fallback (static rendered DOM inspection only; interactive journeys unexercised).\n");
    writeFileSync(join(root, `specs/feat-ui/evidence/critic/${pkt}/receipt.json`), JSON.stringify({ independence: "source-issued-origin", session: { freshContext: true, historyInherited: false } }));
    writeFileSync(join(root, `specs/feat-ui/evidence/critic/${pkt}/report.md`), "# Critic\n- Host context caveat: Claude host auto-injected parent user message(s) via forwardedIntent (2 attachment(s))\n");
    writeTrackedCloseEvidenceSnapshot({ root, featureId: "feat-ui", state: { planSubmission: { profile: "mini" }, rigorHistory: [] }, criticStatus: "skipped-mini-low-risk" });
    const snap = JSON.parse(readFileSync(join(root, "specs/feat-ui/evidence/close-quality-snapshot.json"), "utf8"));
    assert.equal(snap.browserVerificationDepth, "static-fallback");
    const section = renderAuditBundleQualitySection({ root, featureId: "feat-ui", manifest: { evidence: { items: [{ item: `critic-report:${pkt}`, status: "carried" }] } } });
    assert.match(section, /Browser verification depth: `static-fallback`/u);
    assert.match(section, /\| browser-verifier \| browser-verification-depth \| static-fallback \|/u);
    assert.match(section, /\| critic-host-context \| critic-round:a{32} \| degraded \|.*forwardedIntent/u);
    const mini = writeMiniAuditBundleReadme({ root, featureId: "feat-ui", candidateCommit: "b".repeat(40), criticStatus: "skipped-mini-low-risk" });
    assert.match(readFileSync(join(root, mini.path), "utf8"), /Browser verification depth: `static-fallback`/u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
