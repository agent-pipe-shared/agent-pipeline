// SPDX-License-Identifier: SUL-1.0
// C68-D10 step B (PO tile 2026-11-27 "A+B in C68", AC-239): the per-module contract-bypass ratchet. The count per importing module is the existing
// contractBypass report of the boundary check; the recorded baseline lives in architecture/baseline.json ratchetMetrics and is written only by
// the record route. A count may fall or stay; growth fails; a hand edit of the recorded numbers is detected by their digest.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  CONTRACT_BYPASS_BASELINE_PATH,
  contractBypassBaselineFields,
  contractBypassCounts,
  evaluateContractBypassRatchet,
  readContractBypassBaseline,
  recordContractBypassBaseline,
} from "./architecture-contract-bypass-ratchet.mjs";

const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

const report = (counts) => ({ open: Object.values(counts).reduce((a, b) => a + b, 0), modules: Object.entries(counts).map(([id, imports]) => ({ id, imports, examples: [] })) });
const baselineFile = (extra = {}) => ({ schema: "pipeline.architecture-baseline.v1", baselineRevision: 1, acceptedViolations: [], ratchetMetrics: { totalAcceptedViolations: 0, cycleCount: 0, boundaryCrossingsCount: 0, ...extra }, lastEvaluatedAt: "2026-11-27T00:00:00Z" });
function project(baseline) {
  const root = mkdtempSync(path.join(os.tmpdir(), "bypass-ratchet-"));
  roots.push(root);
  mkdirSync(path.join(root, "architecture"), { recursive: true });
  if (baseline !== null) writeFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), `${JSON.stringify(baseline, null, 2)}\n`);
  return root;
}
const recorded = (counts) => baselineFile(contractBypassBaselineFields(counts));
const readBack = (root) => readFileSync(path.join(root, CONTRACT_BYPASS_BASELINE_PATH), "utf8");

test("RCB01 a module whose count grew past its recorded baseline fails and names module, recorded and current count", () => {
  const verdict = evaluateContractBypassRatchet(report({ app: 3, web: 1 }), readContractBypassBaseline(project(recorded({ app: 2, web: 1 }))));
  assert.equal(verdict.status, "findings");
  assert.deepEqual(verdict.growth, [{ module: "app", recorded: 2, current: 3 }]);
});

test("RCB02 an equal count and a shrinking count pass; the shrink is listed so the baseline can be lowered", () => {
  const baseline = readContractBypassBaseline(project(recorded({ app: 2, web: 1 })));
  const equal = evaluateContractBypassRatchet(report({ app: 2, web: 1 }), baseline);
  assert.deepEqual([equal.status, equal.growth, equal.shrunk], ["pass", [], []]);
  const lower = evaluateContractBypassRatchet(report({ app: 1 }), baseline);
  assert.deepEqual([lower.status, lower.growth], ["pass", []]);
  assert.deepEqual(lower.shrunk, [{ module: "app", recorded: 2, current: 1 }, { module: "web", recorded: 1, current: 0 }]);
});

test("RCB03 a project with no recorded baseline is not checked: not-recorded, never a failure", () => {
  for (const root of [project(null), project(baselineFile())]) {
    const verdict = evaluateContractBypassRatchet(report({ app: 5 }), readContractBypassBaseline(root));
    assert.deepEqual([verdict.status, verdict.growth], ["not-recorded", []]);
  }
});

test("RCB04 a module the baseline does not list counts from zero: any bypass in it is growth", () => {
  const verdict = evaluateContractBypassRatchet(report({ app: 1, fresh: 2 }), readContractBypassBaseline(project(recorded({ app: 1 }))));
  assert.deepEqual(verdict.growth, [{ module: "fresh", recorded: 0, current: 2 }]);
});

test("RCB05 a hand-edited or malformed baseline fails closed as invalid, never as a pass", () => {
  const edited = recorded({ app: 1 });
  edited.ratchetMetrics.contractBypassByModule.app = 9; // raised by hand: the digest no longer matches
  const malformed = [
    baselineFile({ contractBypassByModule: { app: -1 }, contractBypassDigest: "x" }),
    baselineFile({ contractBypassByModule: { app: 1.5 }, contractBypassDigest: "x" }),
    baselineFile({ contractBypassByModule: [1], contractBypassDigest: "x" }),
    baselineFile({ contractBypassByModule: { app: 1 } }),
  ];
  for (const baseline of [edited, ...malformed]) {
    const read = readContractBypassBaseline(project(baseline));
    assert.equal(read.status, "invalid", JSON.stringify(baseline.ratchetMetrics));
    const verdict = evaluateContractBypassRatchet(report({ app: 1 }), read);
    assert.equal(verdict.status, "invalid");
    assert.ok(verdict.errors.length > 0);
  }
  const unreadable = project(null);
  writeFileSync(path.join(unreadable, CONTRACT_BYPASS_BASELINE_PATH), "{not json");
  assert.equal(readContractBypassBaseline(unreadable).status, "invalid");
});

test("RCB06 the record route writes the first baseline with its digest and keeps every other key of the file", () => {
  const root = project(baselineFile());
  const result = recordContractBypassBaseline(root, report({ app: 2, web: 1 }));
  assert.deepEqual([result.ok, result.status], [true, "written"]);
  const written = JSON.parse(readBack(root));
  assert.deepEqual(written.ratchetMetrics.contractBypassByModule, { app: 2, web: 1 });
  assert.equal(written.ratchetMetrics.totalAcceptedViolations, 0);
  assert.equal(written.lastEvaluatedAt, "2026-11-27T00:00:00Z");
  assert.equal(readContractBypassBaseline(root).status, "read");
  assert.equal(evaluateContractBypassRatchet(report({ app: 2, web: 1 }), readContractBypassBaseline(root)).status, "pass");
});

test("RCB07 the record route lowers a count, leaves an equal one byte for byte unchanged, and never raises a recorded count", () => {
  const root = project(recorded({ app: 2, web: 1 }));
  const before = readBack(root);
  assert.equal(recordContractBypassBaseline(root, report({ app: 2, web: 1 })).status, "unchanged");
  assert.equal(readBack(root), before);
  const raise = recordContractBypassBaseline(root, report({ app: 3, web: 1 }));
  assert.deepEqual([raise.ok, raise.status, raise.refused], [false, "refused", [{ module: "app", recorded: 2, current: 3 }]]);
  assert.equal(readBack(root), before, "a refused record writes nothing");
  const lower = recordContractBypassBaseline(root, report({ app: 1 }));
  assert.deepEqual([lower.ok, lower.status], [true, "written"]);
  assert.deepEqual(JSON.parse(readBack(root)).ratchetMetrics.contractBypassByModule, { app: 1 });
});

test("RCB08 once a baseline exists the record route refuses a module it does not list, a missing file and an invalid baseline", () => {
  const root = project(recorded({ app: 1 }));
  const before = readBack(root);
  assert.deepEqual(recordContractBypassBaseline(root, report({ app: 1, fresh: 1 })).refused, [{ module: "fresh", recorded: 0, current: 1 }]);
  assert.equal(readBack(root), before);
  assert.equal(recordContractBypassBaseline(project(null), report({ app: 1 })).status, "refused");
  const edited = recorded({ app: 1 });
  edited.ratchetMetrics.contractBypassByModule.app = 9;
  const invalid = recordContractBypassBaseline(project(edited), report({ app: 1 }));
  assert.deepEqual([invalid.ok, invalid.status], [false, "refused"]);
});

test("RCB09 the counts are read from the boundary check's contractBypass report, one number per importing module in a fixed order", () => {
  assert.deepEqual(contractBypassCounts({ open: 3, modules: [{ id: "web", imports: 1, examples: [] }, { id: "app", imports: 2, examples: [] }] }), { app: 2, web: 1 });
  assert.deepEqual(contractBypassCounts({ open: 0, modules: [] }), {});
  assert.deepEqual(contractBypassCounts(null), {});
});
