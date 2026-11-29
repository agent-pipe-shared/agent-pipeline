// SPDX-License-Identifier: SUL-1.0
// C71 W-U4 (ADR-0105 addendum): a PRD that names a non-technical audience leads to a Spec criterion for a plain-language user guide.
// Cases: UG-1..UG-4 the pure reader; UG-5..UG-6 the readiness advisory (never a block); UG-7..UG-8 the close readback open item.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectUserGuideDuty } from "./spec-user-guide-duty.mjs";
import { inspectPlanDeliveryHandoff } from "./plan-handoff-readiness.mjs";
import { closeQualityReadback } from "./close-quality-readback.mjs";

const PRD_DE = "# PRD\n\n## User documentation (optional)\nAudience: non-technical (German)\n";
// The Evidence cell names no test path on purpose: a path would send the hand-off inspection to git, which a temporary directory is not.
const spec = (...criteria) => `# Spec\n\n## Acceptance criteria\n\n| # | Criterion | Evidence |\n|---|---|---|\n${criteria.map((text, i) => `| AC-${i + 1} | ${text} | named suite |`).join("\n")}\n`;
const WITH_GUIDE = spec("WHEN a family member opens the guide, THE SYSTEM SHALL ship a plain-language user guide [user-guide: German]. Journeys: first start; a second action after an error. Asserts: the guide file exists.");
const WITHOUT_GUIDE = spec("WHEN a note is stored, THE SYSTEM SHALL keep it. [not user-facing: storage only]");

test("UG-1 no marker: not-applicable, whatever the Spec holds; an unfilled or commented marker is no marker", () => {
  assert.equal(inspectUserGuideDuty("# PRD\n\nFor the family.\n", WITHOUT_GUIDE).status, "not-applicable");
  assert.equal(inspectUserGuideDuty("Audience: non-technical (<language>)\n", WITHOUT_GUIDE).status, "not-applicable");
  assert.equal(inspectUserGuideDuty("<!-- Audience: non-technical (German) -->\n", WITHOUT_GUIDE).status, "not-applicable");
  assert.equal(inspectUserGuideDuty("Audience: technical (German)\n", WITHOUT_GUIDE).status, "not-applicable");
  assert.equal(inspectUserGuideDuty(undefined, undefined).status, "not-applicable");
});

test("UG-2 marker without the criterion: missing, with a one-line repair naming the marker and the language", () => {
  const result = inspectUserGuideDuty(PRD_DE, WITHOUT_GUIDE);
  assert.equal(result.status, "missing");
  assert.equal(result.language, "German");
  assert.ok(result.repair.includes("[user-guide: German]") && !result.repair.includes("\n"), result.repair);
});

test("UG-3 marker with the same-language criterion: covered; the language compares case-insensitively", () => {
  assert.deepEqual(inspectUserGuideDuty(PRD_DE, WITH_GUIDE), { status: "covered", language: "German", criterionId: "AC-1" });
  assert.equal(inspectUserGuideDuty("- Audience: non-technical (german)\n", WITH_GUIDE).status, "covered");
});

test("UG-4 a criterion in another language, an unfilled template marker or one inside an HTML comment covers nothing", () => {
  assert.equal(inspectUserGuideDuty(PRD_DE, spec("WHEN x, THE SYSTEM SHALL y [user-guide: French].")).status, "missing");
  assert.equal(inspectUserGuideDuty(PRD_DE, spec("WHEN x, THE SYSTEM SHALL y [user-guide: <language>].")).status, "missing");
  assert.equal(inspectUserGuideDuty(PRD_DE, `${WITHOUT_GUIDE}\n<!-- | AC-9 | WHEN x, THE SYSTEM SHALL y [user-guide: German]. | named suite | -->\n`).status, "missing");
});

// --- readiness advisory -------------------------------------------------------------------------
const sha = (text) => createHash("sha256").update(text).digest("hex");
function handoff(prd, specText) {
  const root = mkdtempSync(join(tmpdir(), "ug-"));
  try {
    mkdirSync(join(root, "specs", "f"), { recursive: true });
    writeFileSync(join(root, "specs", "f", "spec.md"), specText);
    if (prd !== null) writeFileSync(join(root, "specs", "f", "prd.md"), prd);
    return inspectPlanDeliveryHandoff({ rootDir: root, specPath: "specs/f/spec.md", expectedSpecSha256: sha(specText) }, { observeScope: () => ({ requiresEnforcement: true }) });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const READY_SPEC = (extra = "") => spec(`WHEN the user clicks start, THE SYSTEM SHALL show the list. Journeys: reload in the middle. Asserts: the stored list holds three rows. ${extra}`);

test("UG-5 readiness: a missing guide criterion is a named advisory and the hand-off stays ready (never a block)", () => {
  const result = handoff(PRD_DE, READY_SPEC());
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.code, "PLR-HANDOFF-READY");
  assert.equal(result.advisories.length, 1);
  assert.equal(result.advisories[0].code, "PLR-HANDOFF-USER-GUIDE-MISSING");
  assert.ok(result.advisories[0].message.includes("[user-guide: German]"), result.advisories[0].message);
});

test("UG-6 readiness: no marker, no PRD, or a covering criterion adds no advisory", () => {
  for (const [prd, text] of [["# PRD\n", READY_SPEC()], [null, READY_SPEC()], [PRD_DE, READY_SPEC("Guide [user-guide: German].")]]) {
    const result = handoff(prd, text);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.advisories, undefined);
  }
});

// --- close readback -----------------------------------------------------------------------------
const closeRow = (prd, specText) => closeQualityReadback({ featureId: "f", readers: {
  exists: () => true, listDir: () => [], readBytes: (rel) => { if (rel === "specs/f/prd.md") { if (prd === null) throw new Error("absent"); return Buffer.from(prd); } if (rel === "specs/f/spec.md") return Buffer.from(specText); throw new Error("absent"); },
} }).find((r) => r.id === "journey-coverage");

test("UG-7 close: a missing guide criterion is listed as an open item with the remedy, never as present", () => {
  const row = closeRow(PRD_DE, WITHOUT_GUIDE);
  assert.equal(row.status, "missing");
  assert.ok(row.evidence.includes("user guide for non-technical readers in German: no criterion"), row.evidence);
  assert.ok(row.remedy.includes("[user-guide: German]"), row.remedy);
  const withJourneyGap = closeRow(PRD_DE, spec("WHEN the user clicks start, THE SYSTEM SHALL show the list."));
  assert.equal(withJourneyGap.status, "missing");
  assert.ok(withJourneyGap.evidence.includes("no criterion") && withJourneyGap.evidence.includes("not covered"), withJourneyGap.evidence);
});

test("UG-8 close: covered, no marker or an unreadable PRD adds nothing new", () => {
  assert.equal(closeRow(PRD_DE, WITH_GUIDE).evidence.includes("user guide"), false);
  assert.equal(closeRow("# PRD\n", WITHOUT_GUIDE).status, "not-applicable");
  assert.equal(closeRow(null, WITHOUT_GUIDE).status, "not-applicable");
});
