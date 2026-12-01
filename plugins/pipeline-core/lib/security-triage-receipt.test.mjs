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
  assert.deepEqual(lib.dismissalCheckLines(root, T0), [`${lib.TRIAGE_DISMISSAL_PREFIX} ${ids[0]} (accepted-with-reason): reviewed`], "one finding: the exact line of before");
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
