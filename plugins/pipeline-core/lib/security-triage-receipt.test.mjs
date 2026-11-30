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
