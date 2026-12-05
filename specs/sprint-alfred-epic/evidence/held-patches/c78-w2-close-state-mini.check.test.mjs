// SPDX-License-Identifier: SUL-1.0
// C78 W2-3 (AC-264): verifies the held patch and notes exist, are non-empty, touch only the scoped files, and carry GF17-3/GF17-8/GF17-9 fixes.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c78-w2-close-state-mini.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c78-w2-close-state-mini.notes.md", import.meta.url));

const ALLOWED = new Set([
  "plugins/pipeline-core/lib/close-acceptance-record.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record-read.mjs",
  "plugins/pipeline-core/lib/close-acceptance-record.test.mjs",
  "plugins/pipeline-core/scripts/reconcile-backlog-delivery.mjs",
  "plugins/pipeline-core/scripts/reconcile-backlog-delivery.test.mjs",
  "plugins/pipeline-core/lib/rigor-floor-core.mjs",
  "plugins/pipeline-core/scripts/rigor-floor.mjs",
  "plugins/pipeline-core/scripts/rigor-floor.test.mjs",
  "schemas/pipeline.rigor-derivation.v1.json",
  "plugins/pipeline-core/lib/project-onboarding-v3-author-identity.mjs",
  "plugins/pipeline-core/lib/onboarding-init-first-form.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.mjs",
  "plugins/pipeline-core/scripts/onboarding-init-intake-author.test.mjs",
]);

const PROTECTED_PATTERNS = [
  /^plugins\/pipeline-core\/hooks\/guard-(?:git|testpath|testpath-override|gate-strength|push(?:-v2)?)\.test\.mjs$/u,
  /^harness\/scripts\/(?:verify\.mjs|pipeline-state\.test\.mjs)$/u,
  /^harness\/verify-suites\.json$/u,
  /^plugins\/pipeline-core\/hooks\/hooks\.json$/u,
  /^plugins\/pipeline-core\/lib\/(?:entrypoint|critical-human-proof-policy|public-core-origin-allowlist|self-application-attestation-gate)\.test\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/notebook-write-coverage\.test\.mjs$/u,
];

test("c78-w2-close-state-mini patch and notes exist and are non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(statSync(NOTES).size > 0);
});

test("c78-w2-close-state-mini patch touches all and only the 13 scoped files and excludes protected paths", () => {
  const patchText = readFileSync(PATCH, "utf8");
  const touched = [...patchText.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) {
    assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
    for (const re of PROTECTED_PATTERNS) assert.equal(re.test(path), false, `protected file in patch: ${path}`);
  }
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing scoped file in patch: ${required}`);
});

test("c78-w2-close-state-mini patch carries GF17-3, GF17-8, and GF17-9 symbols", () => {
  const patchText = readFileSync(PATCH, "utf8");
  assert.match(patchText, /\+export function acceptanceClosureClassification\(/u);
  assert.match(patchText, /\+export function renderHandoverAcceptanceSummary\(/u);
  assert.match(patchText, /\+export function syncHandoverResolvedOpenChecks\(/u);
  assert.match(patchText, /\+export function classifyRigorPath\(/u);
  assert.match(patchText, /\+export function countRigorPathClasses\(/u);
  assert.match(patchText, /\+\s+pathBreakdown\b/u);
  assert.match(patchText, /\+export function authorIdentityPreflight\(/u);
});
