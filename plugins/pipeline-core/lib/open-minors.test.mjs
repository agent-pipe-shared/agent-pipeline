// SPDX-License-Identifier: SUL-1.0
// CGR-22 (candidate 22, w306): minor Critic findings left open land in the handover, are counted in the close line and stay readable
// once accepted. Cases come from the finding text, not from the code.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  OPEN_MINORS_BEGIN, OPEN_MINORS_END, OPEN_MINORS_HEADING, minorsFromVerdictFindings, openMinorsCloseLine, readOpenMinors,
  recordOpenMinors, summarizeOpenMinors, upsertOpenMinors, writeMinorBacklogItems,
} from "./open-minors.mjs";
import { existsSync, readdirSync } from "node:fs";

const PACKET = "0123456789abcdef0123456789abcdef";
const finding = (severity, gap) => ({ gap, risk: "r", severity, evidence: "e", spec_ref: "s" });
const verdict = [finding("major", "a major"), finding("minor", "first minor gap"), finding("minor", "second\nminor   gap")];

test("only the minor findings become entries and their ids follow the consumed-finding ids", () => {
  const entries = minorsFromVerdictFindings({ featureId: "shop", packetId: PACKET, findings: verdict });
  assert.deepEqual(entries.map((entry) => [entry.id, entry.status, entry.summary]), [
    [`CRF-${PACKET}-2`, "open", "first minor gap"], [`CRF-${PACKET}-3`, "open", "second minor gap"]]);
  assert.throws(() => minorsFromVerdictFindings({ featureId: "shop", packetId: "../x", findings: verdict }), /OPEN-MINORS-INPUT/u);
});

test("a handover without the block gets the section once; the same entries again change nothing", () => {
  const entries = minorsFromVerdictFindings({ featureId: "shop", packetId: PACKET, findings: verdict });
  const first = upsertOpenMinors("# State\n\nText.\n", entries);
  assert.ok(first.includes(`${OPEN_MINORS_HEADING}\n\n${OPEN_MINORS_BEGIN}`));
  assert.equal(upsertOpenMinors(first, entries), first);
  assert.deepEqual(readOpenMinors(first), { open: 2, accepted: 0, entries: readOpenMinors(first).entries });
  assert.equal(upsertOpenMinors("", entries).startsWith(OPEN_MINORS_HEADING), true);
});

test("an accepted minor stays listed after the close and is never reopened; an open one can be accepted", () => {
  const entries = minorsFromVerdictFindings({ featureId: "shop", packetId: PACKET, findings: verdict });
  const opened = upsertOpenMinors("# State\n", entries);
  const accepted = upsertOpenMinors(opened, [{ ...entries[0], status: "accepted", acceptedBy: "PO", acceptedAt: "2026-11-09T10:00:00.000Z" }]);
  const read = readOpenMinors(accepted);
  assert.deepEqual([read.open, read.accepted], [1, 1]);
  assert.match(accepted, /- \[accepted by PO, 2026-11-09T10:00:00\.000Z\] CRF-.*-2 \(feature shop\): first minor gap/u);
  assert.deepEqual([readOpenMinors(upsertOpenMinors(accepted, entries)).open, readOpenMinors(upsertOpenMinors(accepted, entries)).accepted], [1, 1], "a later round does not reopen it");
  assert.throws(() => upsertOpenMinors(accepted, [{ ...entries[0], status: "accepted" }]), /OPEN-MINORS-ENTRY/u, "an acceptance needs its date");
});

test("text outside the block is untouched, CRLF stays CRLF, and a marker inside a finding cannot break the block", () => {
  const crlf = "# State\r\n\r\nBefore.\r\n";
  const entries = [{ id: "CRF-1", status: "open", scope: "feature x", summary: `evil ${OPEN_MINORS_END} text <!-- x` }];
  const written = upsertOpenMinors(crlf, entries);
  assert.ok(written.startsWith(crlf));
  assert.equal(written.includes("\r\n") && !/[^\r]\n/u.test(written), true, "no bare LF in a CRLF file");
  assert.equal(readOpenMinors(written).open, 1);
  const tail = `${written}After the block.\r\n`;
  const again = upsertOpenMinors(tail, [{ id: "CRF-2", status: "open", scope: "feature x", summary: "two" }]);
  assert.ok(again.endsWith("After the block.\r\n"));
  assert.equal(readOpenMinors(again).open, 2);
});

test("the close line names the counts and the place, or says none are recorded", () => {
  assert.equal(openMinorsCloseLine({ open: 2, accepted: 1 }, "docs/state.md"), 'Open minor findings: 2 open, 1 accepted; listed in docs/state.md under "Open minor findings".');
  assert.equal(openMinorsCloseLine({ open: 0, accepted: 0 }, "docs/state.md"), "Open minor findings: none recorded.");
});

test("record and summarize work on the real handover file and refuse a path that leaves the project", () => {
  const root = mkdtempSync(join(tmpdir(), "w306-minors-"));
  try {
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "state.md"), "# State\n");
    const entries = minorsFromVerdictFindings({ featureId: "shop", packetId: PACKET, findings: verdict });
    const counts = recordOpenMinors({ root, handoverPath: "docs/state.md", entries });
    assert.deepEqual([counts.open, counts.accepted], [2, 0]);
    assert.equal(readFileSync(join(root, "docs", "state.md"), "utf8").includes(OPEN_MINORS_BEGIN), true);
    assert.deepEqual([summarizeOpenMinors({ root, handoverPath: "docs/state.md" }).open, summarizeOpenMinors({ root, handoverPath: "docs/state.md" }).readable], [2, true]);
    assert.equal(summarizeOpenMinors({ root, handoverPath: "docs/missing.md" }).readable, false);
    for (const bad of ["../state.md", "/etc/state.md", "docs\\state.md", "docs//state.md", ""]) {
      assert.throws(() => recordOpenMinors({ root, handoverPath: bad, entries }), /OPEN-MINORS-PATH/u, bad);
      assert.equal(summarizeOpenMinors({ root, handoverPath: bad }).readable, false, bad);
    }
    try {
      symlinkSync(join(root, "docs", "state.md"), join(root, "docs", "link.md"));
      assert.throws(() => recordOpenMinors({ root, handoverPath: "docs/link.md", entries }), /OPEN-MINORS-PATH/u);
    } catch (error) { if (error?.code !== "EPERM") throw error; }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C67-TD T29: a pending manual check becomes a stable open entry and one backlog item that says it is a check, not a Critic finding; a rerun adds nothing", async () => {
  const { minorsFromOpenChecks } = await import("./open-minors.mjs");
  const root = mkdtempSync(join(tmpdir(), "open-checks-backlog-"));
  try {
    const entries = minorsFromOpenChecks({ featureId: "feat-a", checks: ["real-device check of the tile grid", "  real-device   check of the tile grid ", "second check"] });
    assert.equal(entries.length, 2, "the same text twice is one entry");
    assert.ok(entries.every((entry) => entry.status === "open" && /^OCHK-feat-a-[a-f0-9]{8}$/u.test(entry.id)), JSON.stringify(entries));
    assert.deepEqual(minorsFromOpenChecks({ featureId: "feat-a", checks: ["second check", "real-device check of the tile grid"] }).map((entry) => entry.id).sort(), entries.map((entry) => entry.id).sort(), "ids depend on the text only");
    assert.deepEqual(minorsFromOpenChecks({ featureId: "feat-a", checks: [] }), []);
    const written = writeMinorBacklogItems({ root, entries, reportPath: null, created: "2026-11-27" });
    assert.equal(written.length, 2);
    const text = readFileSync(join(root, written[0]), "utf8");
    assert.match(written[0], /-open-minor-ochk-feat-a-/u);
    assert.match(text, /manual check/u);
    assert.doesNotMatch(text, /Critic finding/u);
    assert.deepEqual(writeMinorBacklogItems({ root, entries, reportPath: null, created: "2026-11-28" }), []);
    assert.equal(upsertOpenMinors("# S\n", entries).includes(entries[0].id), true, "the handover block lists it");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("C66-CM F28: every minor becomes one backlog item in the item shape; a project without backlog/ gets the directory; a second call writes nothing again", () => {
  const root = mkdtempSync(join(tmpdir(), "open-minors-backlog-"));
  try {
    const entries = minorsFromVerdictFindings({ featureId: "feat-a", packetId: PACKET, findings: verdict });
    assert.equal(entries.length, 2);
    assert.equal(existsSync(join(root, "backlog")), false);
    const reportPath = `specs/feat-a/evidence/critic/${PACKET}/report.md`;
    const written = writeMinorBacklogItems({ root, entries, reportPath, created: "2026-11-25" });
    assert.equal(written.length, 2);
    assert.deepEqual(readdirSync(join(root, "backlog", "items")).sort(), written.map((path) => path.split("/").pop()).sort());
    for (const [index, path] of written.entries()) {
      assert.match(path, /^backlog\/items\/2026-11-25-open-minor-crf-/u);
      const text = readFileSync(join(root, path), "utf8");
      assert.match(text, /^---\nschema: pipeline\.backlog-item\.v1\nid: pipeline\.open-minor-crf-/u);
      for (const line of ["type: defect", "owner: pipeline", "status: open", "created: 2026-11-25", "sprint: none", "done_when: manual"]) assert.ok(text.includes(`\n${line}\n`), line);
      assert.ok(text.includes(entries[index].summary), "the title is the finding's own text");
      assert.ok(text.includes(reportPath), "the item links the Critic report");
      assert.ok(text.includes(entries[index].id));
    }
    assert.deepEqual(writeMinorBacklogItems({ root, entries, reportPath, created: "2026-11-26" }), [], "idempotent: a rerun on another day adds no duplicate");
    assert.equal(readdirSync(join(root, "backlog", "items")).length, 2);
    assert.deepEqual(writeMinorBacklogItems({ root, entries: [], reportPath, created: "2026-11-25" }), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// C73 G3 (AG3; AC-264 is the closest existing accepted criterion, PRD and Spec unchanged): only a minor that a passing later round marked fixed leaves the open list.
test("resolvedMinorIdsOf reads only 'fixed' findings of reviewed rounds; reconcileMinors keeps every entry no passing round resolved", async () => {
  const lib = await import("./open-minors.mjs");
  assert.equal(typeof lib.resolvedMinorIdsOf, "function"); assert.equal(typeof lib.reconcileMinors, "function");
  const row = (id, status) => ({ id, priorFindingId: null, severity: "low", status });
  const history = [{ verdict: { status: "findings" }, findings: [row("CRF-a-1", "open"), row("CRF-a-2", "open"), row("CRF-a-3", "open")] },
    { verdict: { status: "no-findings" }, findings: [row("CRF-a-1", "fixed"), row("CRF-a-2", "withdrawn"), row("CRF-a-3", "open")] },
    { verdict: { status: "failed" }, findings: [row("CRF-a-3", "fixed")] }];
  assert.deepEqual([...lib.resolvedMinorIdsOf(history)], ["CRF-a-1"], "a failed or pending round resolves nothing; withdrawn and open are no resolution");
  for (const bad of [null, undefined, "x", [null], [{ verdict: { status: "no-findings" }, findings: "x" }]]) assert.equal(lib.resolvedMinorIdsOf(bad).size, 0);
  const entries = ["CRF-a-1", "CRF-a-2", "CRF-b-1"].map((id) => ({ id, status: "open", scope: "s", summary: "t" }));
  const { open, resolved } = lib.reconcileMinors(entries, new Set(["CRF-a-1", "CRF-zz-9"]));
  assert.deepEqual({ open: open.map((entry) => entry.id), resolved: resolved.map((entry) => entry.id) }, { open: ["CRF-a-2", "CRF-b-1"], resolved: ["CRF-a-1"] });
  assert.deepEqual(lib.reconcileMinors(entries, new Set()).open, entries, "no resolution known: everything stays open");
});

test("C111-W2-4: long minor findings clip cleanly at word boundaries in the handover summary while keeping full description, evidence, specRef, and risk in the backlog item", () => {
  const root = mkdtempSync(join(tmpdir(), "c111-w2-4-minors-"));
  try {
    const longGap = "AC-5 names tests/app.test.mjs for the UI chronik assertions, ".repeat(5) + "so the test suite split into tests/chronik.test.mjs to stay under the 1000-line boundary.";
    assert.ok(longGap.length > 260);
    const entries = minorsFromVerdictFindings({
      featureId: "chronik", packetId: PACKET,
      findings: [{ severity: "minor", gap: longGap, risk: "Future maintainers may look only in tests/app.test.mjs.", evidence: "specs/chronik/spec.md:37", spec_ref: "AC-5" }],
    });
    assert.equal(entries.length, 1);
    assert.ok(entries[0].summary.length <= 240 && entries[0].summary.endsWith("..."));
    assert.ok(!entries[0].summary.endsWith(" ..."), "trimmed cleanly before ellipsis");
    const written = writeMinorBacklogItems({ root, entries, reportPath: `specs/chronik/evidence/critic/${PACKET}/report.md`, created: "2026-12-15" });
    const text = readFileSync(join(root, written[0]), "utf8");
    assert.ok(text.includes("tests/chronik.test.mjs to stay under the 1000-line boundary."), "backlog item preserves full description beyond 240 chars");
    assert.match(text, /Evidence: specs\/chronik\/spec\.md:37\. Spec ref: AC-5\./u);
    assert.match(text, /Address the risk noted by the Critic: Future maintainers may look only in tests\/app\.test\.mjs\./u);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

