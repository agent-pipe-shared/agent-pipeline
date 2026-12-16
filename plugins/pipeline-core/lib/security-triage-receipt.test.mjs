// SPDX-License-Identifier: SUL-1.0
// C73 G10a (AC-264 is the closest accepted criterion; PRD and Spec unchanged): a dismissal (`accepted-with-reason`) carries a lifetime bound and an expired one is re-shown.
// The bound is a per-row `expiresAt` (never a new document key: the evidence-only check of critic-evidence-carry admits exactly the two keys of the closed document shape). A row
// without it is a row written before the bound existed; it keeps today's behaviour, so no old receipt becomes a time bomb. `now` is injectable, like the `expires` of the scanner exceptions.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const lib = await import("./security-triage-receipt.mjs");
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-11-30T10:00:00.000Z");
const FINDINGS = [
  { tool: "semgrep", rule: "pipeline-default-dom-sink", severity: "high", path: "src/a.js", line: 3 },
  { tool: "semgrep", rule: "pipeline-default-sql-string-build", severity: "medium", path: "src/db.js", line: 9 },
];

function project(t) {
  const root = mkdtempSync(join(tmpdir(), "triage-lifetime-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({ findings: FINDINGS, execution: null }));
  return root;
}
const ids = FINDINGS.map((finding) => lib.securityFindingId(finding));
const writeRows = (root, rows) => { mkdirSync(join(root, "project"), { recursive: true }); writeFileSync(join(root, lib.SECURITY_TRIAGE_RECEIPTS_PATH), `${JSON.stringify({ schema: lib.SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts: rows })}\n`); };
const row = (findingId, decision, extra = {}) => ({ findingId, decision, reason: "reviewed", recordedAt: "2026-11-01T00:00:00.000Z", ...extra });
const openIds = (root, now) => lib.untriagedFindings(root, now).map((entry) => entry.id).sort();

test("C73 G10a: the writer gives a dismissal an expiry from the injected clock and leaves a fixed finding without one", (t) => {
  const root = project(t);
  const written = lib.recordTriageReceipts({ root, findingIds: [ids[0]], decision: "accepted-with-reason", reason: "bound parameters", now: T0 });
  assert.equal(typeof lib.TRIAGE_DISMISSAL_LIFETIME_DAYS, "number", "the lifetime is one named constant");
  assert.ok(lib.TRIAGE_DISMISSAL_LIFETIME_DAYS >= 1);
  assert.equal(written[0].expiresAt, new Date(T0.getTime() + lib.TRIAGE_DISMISSAL_LIFETIME_DAYS * DAY).toISOString());
  const fixed = lib.recordTriageReceipts({ root, findingIds: [ids[1]], decision: "fixed", reason: "replaced", now: T0 });
  assert.equal(Object.hasOwn(fixed[0], "expiresAt"), false, "a fixed finding has no lifetime");
  const stored = JSON.parse(readFileSync(join(root, lib.SECURITY_TRIAGE_RECEIPTS_PATH), "utf8"));
  assert.deepEqual(Object.keys(stored).sort(), ["receipts", "schema"], "the document keeps exactly its two keys");
  assert.equal(lib.readTriageReceipts(root).receipts.length, 2);
});

test("C73 G10a: an expired dismissal is re-shown as an open finding and drops out of the dismissal list; before its expiry nothing changes", (t) => {
  const root = project(t);
  lib.recordTriageReceipts({ root, findingIds: ids, decision: "accepted-with-reason", reason: "bound parameters", now: T0 });
  const inside = new Date(T0.getTime() + (lib.TRIAGE_DISMISSAL_LIFETIME_DAYS - 1) * DAY);
  const after = new Date(T0.getTime() + (lib.TRIAGE_DISMISSAL_LIFETIME_DAYS + 1) * DAY);
  assert.deepEqual(openIds(root, inside), []);
  assert.equal(lib.dismissalCheckLines(root, inside).length, 2);
  assert.deepEqual(openIds(root, after), [...ids].sort(), "both dismissals are open again");
  assert.deepEqual(lib.dismissalCheckLines(root, after), [], "an expired dismissal is no standing dismissal");
  assert.equal(lib.triageReceiptRows(root, after).length, 0, "the acceptance card lists only standing receipts");
  assert.equal(lib.triageLimitSentence(root, after), null);
});

test("C73 G10a: the LATEST receipt of a finding decides; a later fixed closes an expired dismissal, a later fresh dismissal renews it, a later expired one re-opens a fixed", (t) => {
  const root = project(t);
  const expired = new Date(T0.getTime() + 400 * DAY);
  const old = row(ids[0], "accepted-with-reason", { recordedAt: T0.toISOString(), expiresAt: new Date(T0.getTime() + DAY).toISOString() });
  writeRows(root, [old, row(ids[0], "fixed"), row(ids[1], "fixed"), row(ids[1], "accepted-with-reason", { recordedAt: T0.toISOString(), expiresAt: new Date(T0.getTime() + DAY).toISOString() })]);
  assert.deepEqual(openIds(root, expired), [ids[1]], "ids[0]: dismissal then fixed is closed; ids[1]: fixed then an expired dismissal is open again");
  writeRows(root, [old, row(ids[0], "accepted-with-reason", { recordedAt: expired.toISOString(), expiresAt: new Date(expired.getTime() + 30 * DAY).toISOString() })]);
  assert.deepEqual(openIds(root, expired).includes(ids[0]), false, "a fresh dismissal after an expired one renews it");
});

test("C73 G10a: a row without an expiry (written before the bound existed) never expires, and a row with an unreadable expiry is dropped and counted", (t) => {
  const root = project(t);
  const far = new Date(T0.getTime() + 3650 * DAY);
  writeRows(root, [row(ids[0], "accepted-with-reason"), row(ids[1], "accepted-with-reason", { expiresAt: "next week" })]);
  assert.equal(lib.readTriageReceipts(root).dropped, 1);
  assert.deepEqual(openIds(root, far), [ids[1]], "the legacy row still dismisses, the row with the bad expiry is no receipt");
  assert.equal(lib.dismissalCheckLines(root, far).length, 1);
});

test("C73 G10a: the expiry bounds only the dismissal count of the acceptance limit: expired dismissals stop counting toward the 8", (t) => {
  const root = project(t);
  const rows = ids.map((findingId) => row(findingId, "accepted-with-reason", { recordedAt: T0.toISOString(), expiresAt: new Date(T0.getTime() + DAY).toISOString() }));
  writeRows(root, rows);
  assert.equal(lib.dismissalCheckLines(root, T0).length, 2);
  assert.equal(lib.dismissalCheckLines(root, new Date(T0.getTime() + 2 * DAY)).length, 0);
  assert.equal(lib.triageLimitExceededSentence(root, new Date(T0.getTime() + 2 * DAY)), null);
});

// C73 G13 (AG4; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): the acceptance list carries dismissals AGGREGATED per rule and file, so the cap of 8 bounds lines, never single findings.
const RULE = "pipeline-default-dom-sink";
const domFinding = (path, line) => ({ tool: "semgrep", rule: RULE, severity: "medium", path, line });
// eleven findings of ONE rule in three files (4 + 4 + 3)
const ELEVEN = [...[1, 2, 3, 4].map((n) => domFinding("src/a.js", n)), ...[1, 2, 3, 4].map((n) => domFinding("src/b.js", n)), ...[1, 2, 3].map((n) => domFinding("src/c.js", n))];
function projectOf(t, findings) {
  const root = mkdtempSync(join(tmpdir(), "triage-aggregate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({ findings, execution: null }));
  return root;
}
const idsOf = (findings) => findings.map((finding) => lib.securityFindingId(finding));

test("C73 G13 (2): eleven dismissals of one rule in three files are three acceptance lines; each line names the count, rule and file and stays inside the line bound; every finding id stays in the receipt file", (t) => {
  const root = projectOf(t, ELEVEN);
  writeRows(root, idsOf(ELEVEN).map((findingId) => row(findingId, "accepted-with-reason")));
  const lines = lib.dismissalCheckLines(root, T0);
  assert.equal(lines.length, 3, lines.join("\n"));
  for (const [line, path, count] of [[lines.find((entry) => entry.includes("src/a.js")), "src/a.js", 4], [lines.find((entry) => entry.includes("src/b.js")), "src/b.js", 4], [lines.find((entry) => entry.includes("src/c.js")), "src/c.js", 3]]) {
    assert.ok(typeof line === "string", `a line for ${path}`);
    assert.ok(line.startsWith(lib.TRIAGE_DISMISSAL_PREFIX), "the prefix the close filters on stays");
    assert.ok(line.includes(RULE) && line.includes("accepted-with-reason") && new RegExp(`\\b${count}\\b`, "u").test(line), line);
    assert.ok(line.length <= 200, `${line.length} characters`);
  }
  assert.equal(lib.readTriageReceipts(root).receipts.length, 11, "no dismissal is dropped from the receipt file");
  assert.equal(lib.triageLimitExceededSentence(root, T0), null, "three lines fit the cap of 8");
});

test("C73 G13 (2): the aggregated line binds the exact id set: the same count with one other finding is another line, and a group of one keeps today's single-finding line", (t) => {
  const root = projectOf(t, ELEVEN);
  const ids = idsOf(ELEVEN);
  writeRows(root, [ids[0], ids[1]].map((findingId) => row(findingId, "accepted-with-reason")));
  const first = lib.dismissalCheckLines(root, T0);
  writeRows(root, [ids[0], ids[2]].map((findingId) => row(findingId, "accepted-with-reason")));
  const second = lib.dismissalCheckLines(root, T0);
  assert.equal(first.length, 1); assert.equal(second.length, 1);
  assert.notEqual(first[0], second[0], "swapping one finding for another of the same rule and file changes the signed line");
  writeRows(root, [row(ids[0], "accepted-with-reason")]);
  assert.deepEqual(lib.dismissalCheckLines(root, T0), [`${lib.TRIAGE_DISMISSAL_PREFIX} ${ids[0]} (accepted-with-reason) ${RULE} in src/a.js:1: reviewed`], "one finding includes rule, path:line, and reason");
});

test("C73 G13 (2): a later fixed receipt leaves the group; different reasons of one group are all named; two rules in one file are two lines; no scan evidence means no grouping", (t) => {
  const root = projectOf(t, [...ELEVEN.slice(0, 3), { ...domFinding("src/a.js", 9), rule: "pipeline-default-sql-string-build" }]);
  const ids = idsOf([...ELEVEN.slice(0, 3), { ...domFinding("src/a.js", 9), rule: "pipeline-default-sql-string-build" }]);
  writeRows(root, [row(ids[0], "accepted-with-reason", { reason: "output is escaped by the template" }), row(ids[1], "accepted-with-reason", { reason: "the value is a constant" }), row(ids[2], "accepted-with-reason"), row(ids[2], "fixed"), row(ids[3], "accepted-with-reason")]);
  const lines = lib.dismissalCheckLines(root, T0);
  assert.equal(lines.length, 2, lines.join("\n"));
  const group = lines.find((entry) => entry.includes(RULE));
  assert.ok(group.includes("output is escaped by the template") && group.includes("the value is a constant"), group);
  assert.ok(/\b2\b/u.test(group), "the fixed finding is no member of the group");
  const bare = mkdtempSync(join(tmpdir(), "triage-aggregate-bare-")); t.after(() => rmSync(bare, { recursive: true, force: true }));
  writeRows(bare, [row(ids[0], "accepted-with-reason"), row(ids[1], "accepted-with-reason")]);
  assert.equal(lib.dismissalCheckLines(bare, T0).length, 2, "without scan evidence the rule and file are unknown: nothing is grouped");
});

test("C73 G13 (2): the recording warning counts aggregated lines: eleven dismissals in nine files exceed the cap by one and say how the lines come about", (t) => {
  const findings = ELEVEN.map((finding, index) => domFinding(`src/file${Math.min(index, 8)}.js`, index + 1)); // 8 files of one finding and a ninth file of three
  const root = projectOf(t, findings);
  writeRows(root, idsOf(findings).map((findingId) => row(findingId, "accepted-with-reason")));
  const sentence = lib.triageLimitExceededSentence(root, T0) ?? "";
  assert.match(sentence, /^9 accepted-with-reason entries are recorded, but acceptance admits at most 8/u, sentence);
  assert.match(sentence, /11 dismissed findings make 9 acceptance lines/u, sentence);
  assert.match(sentence, /fix at least 1 of those findings/u, sentence);
});

test("C73 G13 (2): the early limit sentence counts aggregated lines: eleven open findings in three files fit; eleven in eleven files name the count; open findings join the standing group of their rule and file", (t) => {
  const grouped = projectOf(t, ELEVEN);
  assert.equal(lib.triageLimitSentence(grouped, T0), null, "three rule-and-file lines would result");
  const spread = projectOf(t, ELEVEN.map((finding, index) => domFinding(`src/view${index}.js`, index + 1)));
  assert.match(lib.triageLimitSentence(spread, T0) ?? "", /^11 findings need triage; acceptance admits at most 8 accepted-with-reason entries: fix at least 3/u);
  const joined = projectOf(t, [...ELEVEN.slice(0, 4), ...ELEVEN.map((finding, index) => domFinding(`src/other${index}.js`, index + 1)).slice(0, 8)]);
  writeRows(joined, idsOf(ELEVEN.slice(0, 4)).map((findingId) => row(findingId, "accepted-with-reason")));
  assert.match(lib.triageLimitSentence(joined, T0) ?? "", /fix at least 1\b/u, "four standing dismissals of one file are ONE line; with eight open files that is nine lines, one over the cap");
  writeRows(joined, idsOf(ELEVEN.slice(0, 4)).map((findingId) => row(findingId, "accepted-with-reason")));
  const room = projectOf(t, [...ELEVEN.slice(0, 4), ...ELEVEN.map((finding, index) => domFinding(`src/other${index}.js`, index + 1)).slice(0, 7)]);
  writeRows(room, idsOf(ELEVEN.slice(0, 4)).map((findingId) => row(findingId, "accepted-with-reason")));
  assert.equal(lib.triageLimitSentence(room, T0), null, "one standing line plus seven open files is eight lines: it fits");
  // C74 W7b (c73-s5a notes:36, AC-264 closest accepted criterion): the other `--open-check` entries and earlier-accepted Critic lines hold lines of the same acceptance list, so the caller hands their number in and they are counted too.
  assert.equal(lib.triageLimitSentence(room, T0, 0), null, "no other entries: unchanged");
  const crowded = lib.triageLimitSentence(room, T0, 2) ?? "";
  assert.match(crowded, /fix at least 2\b/u, `eight finding lines plus two other open checks are ten: ${crowded}`);
  assert.match(crowded, /2 other open checks/u, crowded);
  assert.equal(lib.triageLimitSentence(grouped, T0, 5), null, "three lines plus five others are eight: it fits");
  assert.match(lib.triageLimitSentence(grouped, T0, 6) ?? "", /fix at least 1\b/u, "three lines plus six others are nine");
  assert.equal(lib.triageLimitSentence(room, T0, -1), null, "a count that is not a non-negative integer counts as none");
});

test("C75 K (R-13, AC-264 closest accepted criterion): recordTriageList writes one single-receipt row per entry with ITS OWN reason in one write; one bad entry refuses the whole list, names it, and writes nothing", (t) => {
  const root = project(t);
  const written = lib.recordTriageList({ root, entries: [{ id: ids[0], decision: "accepted-with-reason", reason: "bound parameters" }, { id: ids[1], decision: "fixed", reason: "replaced" }], now: T0 });
  assert.deepEqual(written.map((r) => [r.findingId, r.decision, r.reason]), [[ids[0], "accepted-with-reason", "bound parameters"], [ids[1], "fixed", "replaced"]]);
  assert.equal(written[0].expiresAt, new Date(T0.getTime() + lib.TRIAGE_DISMISSAL_LIFETIME_DAYS * DAY).toISOString(), "a dismissal keeps its lifetime bound");
  assert.equal(Object.hasOwn(written[1], "expiresAt"), false);
  assert.deepEqual(lib.readTriageReceipts(root).receipts, written, "the stored rows are the same single receipts");
  for (const [entries, code, mention] of [
    [[{ id: ids[0], decision: "fixed", reason: "ok" }, { id: "sf-0000000000000000", decision: "fixed", reason: "ok" }], "TRIAGE-UNKNOWN-FINDING", "sf-0000000000000000"],
    [[{ id: ids[0], decision: "fixed", reason: "ok" }, { id: "nope", decision: "fixed", reason: "ok" }], "TRIAGE-FINDING-ID", "nope"],
    [[{ id: ids[0], decision: "fixed", reason: "ok" }, { id: ids[1], decision: "fixed", reason: " " }], "TRIAGE-REASON", ids[1]],
    [[{ id: ids[0], decision: "fixed", reason: "x".repeat(2001) }], "TRIAGE-REASON", ids[0]],
    [[{ id: ids[0], decision: "maybe", reason: "ok" }], "TRIAGE-DECISION", ids[0]],
    [[{ id: ids[0], decision: "fixed", reason: "a" }, { id: ids[0], decision: "fixed", reason: "b" }], "TRIAGE-FINDING-ID", ids[0]],
    [[], "TRIAGE-FINDING-ID", "At least one"],
  ]) {
    const before = readFileSync(join(root, lib.SECURITY_TRIAGE_RECEIPTS_PATH), "utf8");
    assert.throws(() => lib.recordTriageList({ root, entries, now: T0 }), (error) => error.code === code && error.message.includes(mention), `${code}: ${mention}`);
    assert.equal(readFileSync(join(root, lib.SECURITY_TRIAGE_RECEIPTS_PATH), "utf8"), before, "a refused list writes nothing");
  }
});

test("C75 K (R-13): readTriageBatchFile reads only an existing repo-relative file under scratch/ holding a closed array of {id, decision, reason}", (t) => {
  const root = project(t);
  mkdirSync(join(root, "scratch"), { recursive: true });
  const put = (name, value) => { writeFileSync(join(root, "scratch", name), typeof value === "string" ? value : JSON.stringify(value)); return `scratch/${name}`; };
  const good = [{ id: ids[0], decision: "fixed", reason: "ok" }];
  assert.deepEqual(lib.readTriageBatchFile(root, put("ok.json", good)), good);
  const refuses = (path) => assert.throws(() => lib.readTriageBatchFile(root, path), (error) => error.code === "TRIAGE-BATCH-FILE", String(path));
  for (const bad of ["{nope", "{}", "[]", "[1]", [{ id: ids[0], decision: "fixed", reason: "ok", extra: 1 }], [{ id: ids[0], decision: "fixed" }], [{ id: 5, decision: "fixed", reason: "ok" }]]) refuses(put("bad.json", bad));
  for (const path of ["../x.json", "/etc/passwd", "evidence/security-latest.json", "scratch/missing.json", "scratch", "", undefined, "scratch/../evidence/security-latest.json", "scratch\\..\\x.json"]) refuses(path);
});

// ---- C75 AB (Claude 070_15 V2; PO tile 2026-12-03; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): the PO decides an accepted finding in the signed acceptance ----
// A receipt records the agent's PROPOSAL (decidedBy agent-proposal; a receipt of the old shape reads "unrecorded"). It reads decided only when the acceptance covers it: the close writes the decision beside the acceptance record
// (specs/<feature>/evidence/security-triage-decisions.json, a path the follow-up rule admits; the receipts file stays untouched), and a reader counts that claim only against an acceptance digest the caller verified.
const DIGEST = "a".repeat(64);
const proposed = (root, extra = {}) => lib.proposedDismissalRows(root, { now: T0, ...extra }).map((entry) => `${entry.findingId}|${entry.rule}|${entry.path}|${entry.reason}|${entry.decidedBy}`).sort();

test("C75 AB: a recorded dismissal reads proposed (id, rule, file, reason) before the acceptance and decidedBy po-acceptance after it; a fixed receipt is never listed", (t) => {
  const root = project(t);
  lib.recordTriageReceipts({ root, findingIds: [ids[0]], decision: "accepted-with-reason", reason: "bound parameters", now: T0 });
  lib.recordTriageReceipts({ root, findingIds: [ids[1]], decision: "fixed", reason: "replaced", now: T0 });
  assert.deepEqual(lib.readTriageReceipts(root).receipts.map((entry) => entry.decidedBy ?? null), [{ by: "agent-proposal" }, null], "a dismissal records who proposed it; a fixed receipt needs no decision");
  assert.deepEqual(proposed(root), [`${ids[0]}|pipeline-default-dom-sink|src/a.js|bound parameters|agent-proposal`]);
  const receiptsBefore = readFileSync(join(root, lib.SECURITY_TRIAGE_RECEIPTS_PATH), "utf8");
  const decide = () => lib.recordPoAcceptance({ root, featureId: "feature-abc", acceptanceSha256: DIGEST, basis: "signature", coveredLines: lib.dismissalCheckLines(root, T0), now: T0 });
  assert.deepEqual(decide(), [ids[0]]);
  const stored = JSON.parse(readFileSync(join(root, lib.triageDecisionsPath("feature-abc")), "utf8"));
  assert.deepEqual({ schema: stored.schema, decisions: stored.decisions.map((entry) => [entry.findingId, entry.decidedBy]) }, { schema: lib.TRIAGE_DECISIONS_SCHEMA, decisions: [[ids[0], { by: "po-acceptance", basis: "signature", acceptanceSha256: DIGEST }]] });
  assert.equal(lib.standingDismissalRows(root, { now: T0, acceptedDigests: [DIGEST] })[0].decidedBy, "po-acceptance", "the dismissal now reads as decided by the PO's acceptance");
  assert.deepEqual(proposed(root, { acceptedDigests: [DIGEST] }), [], "decided by the verified acceptance");
  assert.equal(readFileSync(join(root, lib.SECURITY_TRIAGE_RECEIPTS_PATH), "utf8"), receiptsBefore, "the receipts file (a project file the follow-up rule does not admit) is untouched");
  assert.deepEqual(decide(), [], "a decided dismissal is not decided twice");
  lib.recordTriageReceipts({ root, findingIds: [ids[0]], decision: "accepted-with-reason", reason: "another reason", now: T0 });
  assert.deepEqual(proposed(root, { acceptedDigests: [DIGEST] }), [`${ids[0]}|pipeline-default-dom-sink|src/a.js|another reason|agent-proposal`], "a dismissal whose line changed since the acceptance is not covered by it");
});

test("C75 AB: a decidedBy claim never counts without the verified acceptance digest, and a receipt the acceptance does not cover stays open", (t) => {
  const root = project(t);
  lib.recordTriageReceipts({ root, findingIds: ids, decision: "accepted-with-reason", reason: "bound parameters", now: T0 });
  const lines = lib.dismissalCheckLines(root, T0);
  const [coveredLine] = lines.filter((line) => line.includes(ids[0]));
  assert.deepEqual(lib.recordPoAcceptance({ root, featureId: "feature-abc", acceptanceSha256: DIGEST, basis: "attribution", coveredLines: [coveredLine, "an unrelated open check"], now: T0 }), [ids[0]]);
  assert.deepEqual(proposed(root, { acceptedDigests: [DIGEST] }), [`${ids[1]}|pipeline-default-sql-string-build|src/db.js|bound parameters|agent-proposal`], "the uncovered receipt is an open item");
  assert.ok(proposed(root).some((line) => line.startsWith(ids[0]) && line.endsWith("po-acceptance-unverified")), "a claim without a verified digest is not a decision");
  assert.deepEqual(proposed(root, { acceptedDigests: ["b".repeat(64)] }).filter((line) => line.startsWith(ids[0])).map((line) => line.split("|").at(-1)), ["po-acceptance-unverified"], "another acceptance's digest does not decide it");
});

test("C75 AB: a receipt of the old shape (no decider) reads unrecorded and is listed; an expired or retired dismissal is not; a malformed decidedBy drops the row", (t) => {
  const root = project(t);
  writeRows(root, [row(ids[0], "accepted-with-reason"), row(ids[1], "accepted-with-reason", { decidedBy: { by: "somebody" } })]);
  assert.deepEqual(lib.readTriageReceipts(root), { receipts: [row(ids[0], "accepted-with-reason")], dropped: 1 });
  assert.deepEqual(proposed(root), [`${ids[0]}|pipeline-default-dom-sink|src/a.js|reviewed|unrecorded`]);
  writeRows(root, [row(ids[0], "accepted-with-reason", { recordedAt: T0.toISOString(), expiresAt: new Date(T0.getTime() - DAY).toISOString() }), row(sfOf(99), "accepted-with-reason")]);
  assert.deepEqual(proposed(root), [], "an expired dismissal and one whose finding left the scan are no standing dismissal");
});
const sfOf = (n) => lib.securityFindingId({ tool: "semgrep", rule: `gone-${n}`, path: "src/gone.js", line: n });

// ---- C90-1 (AC-264): line-shift resilient normalized code-line contentFingerprint ----
function projectWithSource(t, files, findings) {
  const root = projectOf(t, findings);
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(root, relPath);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

test("C90-1a: recordTriageReceipt writes contentFingerprint when source line exists; legacy and malformed receipts behave cleanly", (t) => {
  const source = ["const a = 1;", "const b = 2;", "el.innerHTML = input;", "const c = 3;"].join("\n");
  const finding = domFinding("src/a.js", 3);
  const root = projectWithSource(t, { "src/a.js": source }, [finding]);
  const written = lib.recordTriageReceipt({ root, findingId: lib.securityFindingId(finding), decision: "accepted-with-reason", reason: "escaped input", now: T0 });
  assert.match(written.contentFingerprint ?? "", /^sfc-[0-9a-f]{16}$/u);
  const fp = lib.securityFindingContentFingerprint(root, finding);
  assert.equal(written.contentFingerprint, fp);

  // Whitespace normalization produces identical fingerprint; missing/invalid/escaped inputs return null
  const wsRoot = projectWithSource(t, { "src/a.js": ["const a = 1;", "const b = 2;", "  el.innerHTML   =   input;  ", "const c = 3;"].join("\n") }, [finding]);
  assert.equal(lib.securityFindingContentFingerprint(wsRoot, finding), fp);
  assert.equal(lib.securityFindingContentFingerprint("", finding), null);
  assert.equal(lib.securityFindingContentFingerprint(root, { ...finding, path: "" }), null);
  assert.equal(lib.securityFindingContentFingerprint(root, { ...finding, line: 0 }), null);
  assert.equal(lib.securityFindingContentFingerprint(root, { ...finding, line: 1.5 }), null);
  assert.equal(lib.securityFindingContentFingerprint(root, { ...finding, line: 99 }), null);
  assert.equal(lib.securityFindingContentFingerprint(root, { ...finding, path: "../outside.js" }), null);
  assert.equal(lib.securityFindingContentFingerprint(root, { ...finding, path: "/etc/passwd" }), null);
  const emptyLineRoot = projectWithSource(t, { "src/blank.js": "const a = 1;\n   \t  \nconst b = 2;\n" }, []);
  assert.equal(lib.securityFindingContentFingerprint(emptyLineRoot, domFinding("src/blank.js", 2)), null);

  // Legacy receipts without contentFingerprint remain valid; malformed contentFingerprint is dropped
  const legacyId = lib.securityFindingId(FINDINGS[0]);
  const badFpId = lib.securityFindingId(FINDINGS[1]);
  writeRows(root, [
    row(legacyId, "fixed"),
    row(badFpId, "fixed", { contentFingerprint: "sfc-not-hex" }),
  ]);
  const read = lib.readTriageReceipts(root);
  assert.equal(read.dropped, 1);
  assert.equal(read.receipts.length, 1);
  assert.equal(read.receipts[0].findingId, legacyId);
});

test("C90-1b: inserting 10 lines above shifts findingId, yet untriagedFindings, dismissalCheckLines, and triageReceiptRows still recognize the standing receipt without double-counting", (t) => {
  const initialLines = ["// header 1", "// header 2", "// header 3", "// header 4", "el.innerHTML = userInput;", "// footer"];
  const findingBefore = domFinding("src/view.js", 5);
  const idBefore = lib.securityFindingId(findingBefore);
  const root = projectWithSource(t, { "src/view.js": initialLines.join("\n") }, [findingBefore]);
  lib.recordTriageReceipt({ root, findingId: idBefore, decision: "accepted-with-reason", reason: "sanitized upstream", now: T0 });

  // Shift line 5 -> line 15 by inserting 10 lines above
  const inserted = Array.from({ length: 10 }, (_, idx) => `const pad${idx} = ${idx};`);
  const shiftedLines = [...inserted, ...initialLines];
  const findingAfter = domFinding("src/view.js", 15);
  const idAfter = lib.securityFindingId(findingAfter);
  assert.notEqual(idAfter, idBefore, "line shift produces a new findingId");
  writeFileSync(join(root, "src/view.js"), shiftedLines.join("\n"));
  writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({ findings: [findingAfter], execution: null }));

  assert.deepEqual(lib.untriagedFindings(root, T0), [], "shifted finding remains triaged");
  const checkLines = lib.dismissalCheckLines(root, T0);
  assert.equal(checkLines.length, 1, "standing dismissal stays active");
  assert.ok(checkLines[0].includes("sanitized upstream"), checkLines[0]);
  const rows = lib.triageReceiptRows(root, T0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rule, RULE);
  assert.equal(rows[0].path, "src/view.js");

  // Recording a new receipt for the shifted id must not double-count in dismissalCheckLines or triageReceiptRows
  lib.recordTriageReceipt({ root, findingId: idAfter, decision: "accepted-with-reason", reason: "re-confirmed at line 15", now: T0 });
  const afterSecondLines = lib.dismissalCheckLines(root, T0);
  assert.equal(afterSecondLines.length, 1);
  assert.ok(afterSecondLines[0].includes(idAfter) && !afterSecondLines[0].includes("2 accepted-with-reason"), afterSecondLines[0]);
  const afterSecondRows = lib.triageReceiptRows(root, T0);
  const matchedRows = afterSecondRows.filter((r) => r.rule === RULE && r.path === "src/view.js");
  assert.equal(matchedRows.length, 1);
  assert.equal(matchedRows[0].count, undefined, "must not aggregate old and new id for the same shifted finding");
});

test("C90-1c: editing the flagged line re-triggers triage, and occurrenceIndex distinguishes identical lines in one file", (t) => {
  // Part 1: editing the flagged line's normalized code invalidates contentFingerprint and re-triggers triage
  const editLines = ["const init = 1;", "el.innerHTML = payload;", "const done = 2;"];
  const single = domFinding("src/edit.js", 2);
  const editRoot = projectWithSource(t, { "src/edit.js": editLines.join("\n") }, [single]);
  lib.recordTriageReceipt({ root: editRoot, findingId: lib.securityFindingId(single), decision: "accepted-with-reason", reason: "escaped", now: T0 });
  const editShifted = ["// pad 1", "// pad 2", ...editLines];
  const singleShifted = domFinding("src/edit.js", 4);
  writeFileSync(join(editRoot, "src/edit.js"), editShifted.join("\n"));
  writeFileSync(join(editRoot, "evidence", "security-latest.json"), JSON.stringify({ findings: [singleShifted], execution: null }));
  assert.deepEqual(lib.untriagedFindings(editRoot, T0), []);
  editShifted[3] = "el.innerHTML = sanitize(payload);";
  writeFileSync(join(editRoot, "src/edit.js"), editShifted.join("\n"));
  assert.deepEqual(lib.untriagedFindings(editRoot, T0).map((f) => f.id), [lib.securityFindingId(singleShifted)], "editing the flagged line invalidates contentFingerprint and re-triggers triage");
  assert.deepEqual(lib.dismissalCheckLines(editRoot, T0), [], "edited line no longer matches standing dismissal");

  // Part 2: occurrenceIndex distinguishes 1st vs 2nd identical normalized line in the same file
  const lines = [
    "const first = 1;",
    "el.innerHTML = payload;",
    "const middle = 2;",
    "  el.innerHTML   =   payload;  ",
    "const last = 3;",
  ];
  const f1 = domFinding("src/dup.js", 2);
  const f2 = domFinding("src/dup.js", 4);
  const root = projectWithSource(t, { "src/dup.js": lines.join("\n") }, [f1, f2]);
  const fp1 = lib.securityFindingContentFingerprint(root, f1);
  const fp2 = lib.securityFindingContentFingerprint(root, f2);
  assert.match(fp1 ?? "", /^sfc-[0-9a-f]{16}$/u);
  assert.match(fp2 ?? "", /^sfc-[0-9a-f]{16}$/u);
  assert.notEqual(fp1, fp2, "1st vs 2nd occurrence of identical normalized text have distinct fingerprints");

  // Triage only the 1st occurrence; 2nd occurrence stays open
  lib.recordTriageReceipt({ root, findingId: lib.securityFindingId(f1), decision: "accepted-with-reason", reason: "first sink safe", now: T0 });
  assert.deepEqual(lib.untriagedFindings(root, T0).map((f) => f.id), [lib.securityFindingId(f2)]);

  // Insert unrelated lines above both: line numbers shift, 1st stays triaged and 2nd stays open
  const shifted = ["// extra 1", "// extra 2", ...lines];
  const f1Shifted = domFinding("src/dup.js", 4);
  const f2Shifted = domFinding("src/dup.js", 6);
  assert.equal(lib.securityFindingContentFingerprint(projectWithSource(t, { "src/dup.js": shifted.join("\n") }, [f1Shifted, f2Shifted]), f1Shifted), fp1);
  writeFileSync(join(root, "src/dup.js"), shifted.join("\n"));
  writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({ findings: [f1Shifted, f2Shifted], execution: null }));
  assert.deepEqual(lib.untriagedFindings(root, T0).map((f) => f.id), [lib.securityFindingId(f2Shifted)]);
});

test("C91-1a: when evidence/security-latest.v2.json is present, stale receipts not matching any current finding are omitted from triageReceiptRows and standingDismissalRows while active receipts remain", (t) => {
  const activeFinding = domFinding("src/active.js", 3);
  const shiftedBefore = { tool: "semgrep", rule: "pipeline-default-sql-string-build", severity: "medium", path: "src/shifted.js", line: 2 };
  const shiftedAfter = { ...shiftedBefore, line: 5 };
  const staleFinding = { tool: "semgrep", rule: "pipeline-default-weak-hash", severity: "medium", path: "src/removed.js", line: 4 };
  const activeSource = ["const a = 1;", "const b = 2;", "el.innerHTML = userInput;"].join("\n");
  const shiftedSourceBefore = ["const x = 1;", "db.query(rawSql);"].join("\n");
  const shiftedSourceAfter = ["// p1", "// p2", "// p3", "const x = 1;", "db.query(rawSql);"].join("\n");
  const removedSource = ["const h = 1;", "const i = 2;", "const j = 3;", "md5(secret);"].join("\n");
  const root = projectWithSource(t, { "src/active.js": activeSource, "src/shifted.js": shiftedSourceBefore, "src/removed.js": removedSource }, [activeFinding, shiftedBefore, staleFinding]);
  const activeId = lib.securityFindingId(activeFinding);
  const shiftedId = lib.securityFindingId(shiftedBefore);
  const staleId = lib.securityFindingId(staleFinding);
  lib.recordTriageReceipt({ root, findingId: activeId, decision: "accepted-with-reason", reason: "sanitized upstream", now: T0 });
  lib.recordTriageReceipt({ root, findingId: shiftedId, decision: "accepted-with-reason", reason: "bound query", now: T0 });
  lib.recordTriageReceipt({ root, findingId: staleId, decision: "accepted-with-reason", reason: "old dismissed sink", now: T0 });

  // Update source and write ONLY evidence/security-latest.v2.json (remove v1 file so v2 alone drives the current scan).
  rmSync(join(root, "evidence", "security-latest.json"), { force: true });
  rmSync(join(root, "src/removed.js"), { force: true });
  writeFileSync(join(root, "src/shifted.js"), shiftedSourceAfter);
  writeFileSync(join(root, "evidence", "security-latest.v2.json"), JSON.stringify({
    schema: "pipeline.security-evidence.v2",
    capabilities: [{
      capabilityId: "cap.sast",
      tool: { name: "semgrep", version: null },
      status: "FINDINGS",
      findings: [activeFinding, shiftedAfter],
    }],
  }));

  const rows = lib.triageReceiptRows(root, T0);
  assert.deepEqual(rows.map((r) => r.findingId).sort(), [activeId, shiftedId].sort(), "stale receipt is omitted and shifted/active receipts remain");
  assert.equal(rows.some((r) => r.findingId === staleId), false, "stale receipt must not be emitted");
  assert.equal(rows.some((r) => r.rule === null || r.path === null), false, "no null rule or path ('? ?') entries remain");

  const standing = lib.standingDismissalRows(root, { now: T0 });
  assert.deepEqual(standing.map((r) => r.findingId).sort(), [activeId, shiftedId].sort(), "standingDismissalRows omits stale receipt and keeps active ones");
  assert.equal(standing.some((r) => r.rule === null || r.path === null), false, "standingDismissalRows has no null rule/path");
});

test("C93-2B P1-4: single-finding dismissalCheckLines include rule, path, optional :line, decision, and reason bounded to 200 chars, with fallback when scan evidence is absent", (t) => {
  const noLine = { tool: "trivy", rule: "CVE-2026-0001", severity: "medium", path: "package-lock.json" };
  const withLine = domFinding("src/deep/module.js", 42);
  const root = projectOf(t, [withLine, noLine]);
  const [idWithLine, idNoLine] = idsOf([withLine, noLine]);
  writeRows(root, [
    row(idWithLine, "accepted-with-reason", { reason: "validated ".repeat(30) }),
    row(idNoLine, "accepted-with-reason", { reason: "dev dependency only" }),
  ]);
  const lines = lib.dismissalCheckLines(root, T0);
  assert.equal(lines.length, 2);
  const lineA = lines.find((l) => l.includes(idWithLine));
  const lineB = lines.find((l) => l.includes(idNoLine));
  assert.ok(lineA && lineA.length <= 200 && lineA.endsWith("..."), lineA);
  assert.ok(lineA.startsWith(`${lib.TRIAGE_DISMISSAL_PREFIX} ${idWithLine} (accepted-with-reason) ${RULE} in src/deep/module.js:42: `), lineA);
  assert.equal(lineB, `${lib.TRIAGE_DISMISSAL_PREFIX} ${idNoLine} (accepted-with-reason) CVE-2026-0001 in package-lock.json: dev dependency only`);
  const bare = mkdtempSync(join(tmpdir(), "triage-single-bare-"));
  t.after(() => rmSync(bare, { recursive: true, force: true }));
  writeRows(bare, [row(idWithLine, "accepted-with-reason")]);
  assert.deepEqual(lib.dismissalCheckLines(bare, T0), [`${lib.TRIAGE_DISMISSAL_PREFIX} ${idWithLine} (accepted-with-reason): reviewed`]);
});

test("C93-W2-3B GAP-9a: multi-finding dismissalCheckLines include sorted unique compact line numbers and individual finding IDs ahead of clipped reason text while keeping [ids <digest>] intact", (t) => {
  const fHigh = domFinding("src/app.js", 211);
  const fLow = domFinding("src/app.js", 184);
  const root = projectOf(t, [fHigh, fLow]);
  const [idHigh, idLow] = idsOf([fHigh, fLow]);
  const longReason = "validated ".repeat(15).trim();
  writeRows(root, [
    row(idHigh, "accepted-with-reason", { reason: longReason }),
    row(idLow, "accepted-with-reason", { reason: longReason }),
  ]);
  const lines = lib.dismissalCheckLines(root, T0);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.ok(line.length <= 200, `line too long (${line.length}): ${line}`);
  assert.ok(line.includes("L184,L211"), `expected sorted compact lines L184,L211 in: ${line}`);
  assert.match(line, /\[ids [0-9a-f]{12}\]/u, `expected [ids <digest>] intact in: ${line}`);
  assert.ok(line.includes(idLow) && line.includes(idHigh), `expected both finding IDs in: ${line}`);
  assert.ok(line.endsWith("..."), `expected clipped reason text in: ${line}`);
  const idPos = Math.max(line.indexOf(idLow), line.indexOf(idHigh));
  const reasonPos = line.indexOf("validated");
  assert.ok(reasonPos > idPos, `expected finding IDs ahead of clipped reason text in: ${line}`);

  const longRuleFinding1 = { tool: "semgrep", rule: "javascript.lang.security.audit.very-long-rule-name-exceeding-limit", severity: "medium", path: "plugins/pipeline-core/scripts/deep/nested/file-name-for-budget-test.mjs", line: 12 };
  const longRuleFinding2 = { ...longRuleFinding1, line: 45 };
  const longRoot = projectOf(t, [longRuleFinding1, longRuleFinding2]);
  const [lrId1, lrId2] = idsOf([longRuleFinding1, longRuleFinding2]);
  writeRows(longRoot, [row(lrId1, "accepted-with-reason"), row(lrId2, "accepted-with-reason")]);
  const [longLine] = lib.dismissalCheckLines(longRoot, T0);
  assert.ok(longLine.length <= 200, `long line exceeded 200: ${longLine}`);
  assert.match(longLine, /\[ids [0-9a-f]{12}\]/u, `expected [ids <digest>] intact on long rule/path: ${longLine}`);
});

test("C114 P1-D: single-finding dismissalCheckLines compact long rule and path so at least 48 chars of reason remain visible within 200 chars", (t) => {
  const longSingle = {
    tool: "semgrep",
    rule: "plugins.pipeline-core.security.semgrep.pipeline-default-hardcoded-credential-assignment",
    severity: "high",
    path: "specs/onboarding-322ed1235ef6/evidence/security-triage-receipts.json",
    line: 12,
  };
  const root = projectOf(t, [longSingle]);
  const [id] = idsOf([longSingle]);
  const reason = "False positive: receipt stores rule metadata only, never a real secret value";
  writeRows(root, [row(id, "accepted-with-reason", { reason })]);
  const [line] = lib.dismissalCheckLines(root, T0);
  assert.ok(line.length <= 200, `line exceeded 200 (${line.length}): ${line}`);
  assert.ok(line.startsWith(`${lib.TRIAGE_DISMISSAL_PREFIX} ${id} (accepted-with-reason) `), line);
  const colonIdx = line.indexOf(": ", line.indexOf(" in "));
  assert.ok(colonIdx > 0, line);
  const shownReason = line.slice(colonIdx + 2);
  assert.ok(shownReason.length >= 48, `expected >= 48 chars of reason visible, got ${shownReason.length}: ${line}`);
  assert.ok(shownReason.startsWith("False positive: receipt stores rule metadata"), line);
});
