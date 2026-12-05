// SPDX-License-Identifier: SUL-1.0
// c77-w2-close (AC-264; ADR-0128 Decisions 5, 6, 8): verifies held patch structure, allowed files, line-count ceiling, and companion notes.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c77-w2-self-healing-close.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c77-w2-self-healing-close.notes.md", import.meta.url));

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/close-acceptance-record-read.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.test.mjs",
  "plugins/pipeline-core/lib/close-own-output.mjs",
  "plugins/pipeline-core/lib/onboarding-scaffold-paths.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-1.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature-support.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
]);

test("c77-w2 held patch exists, is non-empty, and stays within 1000 lines", () => {
  assert.ok(statSync(PATCH).size > 0);
  const lineCount = readFileSync(PATCH, "utf8").split("\n").length - 1;
  assert.ok(lineCount > 0 && lineCount <= 1000, `expected 1..1000 lines, got ${lineCount}`);
});

test("c77-w2 held patch touches only the 11 owned files and covers GF16-3, GF16-16, GF16-21, and GF16-26", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing expected file in patch: ${required}`);
  for (const symbol of ["withBindingHeldHeal", "autoCommitCloseOutputs", "autoReconcileManifestConflict", "runVerifyWithStaleCleanup", "CLOSE-README-SKELETON", "normalizeAcceptedOpenChecks", "appendEvidenceLinguistAttributes", "linguist-generated=true"]) {
    assert.ok(text.includes(symbol), `missing expected symbol/token in patch: ${symbol}`);
  }
});

test("c77-w2 notes exist and document all slice items", () => {
  const notes = readFileSync(NOTES, "utf8");
  for (const token of ["GF16-3", "GF16-16", "GF16-21", "GF16-26", "AC-264", "ADR-0128"]) {
    assert.ok(notes.includes(token), `notes missing ${token}`);
  }
});
