// SPDX-License-Identifier: SUL-1.0
// C78 W3-2 (AC-264): verifies the held patch and notes exist, are non-empty, touch only the scoped files, and carry AGY17-2/AGY17-7 fixes.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c78-w3-design-companion-triage.patch", import.meta.url));
const NOTES = fileURLToPath(new URL("./c78-w3-design-companion-triage.notes.md", import.meta.url));

const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/design-review-receipt.mjs",
  "plugins/pipeline-core/scripts/design-review-receipt.test.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
  "plugins/pipeline-core/lib/stage0-commit-footprint.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.test.mjs",
]);

const PROTECTED_PATTERNS = [
  /^plugins\/pipeline-core\/hooks\/guard-(?:git|testpath|testpath-override|gate-strength|push(?:-v2)?)\.test\.mjs$/u,
  /^harness\/scripts\/(?:verify\.mjs|pipeline-state\.test\.mjs)$/u,
  /^harness\/verify-suites\.json$/u,
  /^plugins\/pipeline-core\/hooks\/hooks\.json$/u,
  /^plugins\/pipeline-core\/lib\/(?:entrypoint|critical-human-proof-policy|public-core-origin-allowlist|self-application-attestation-gate)\.test\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/notebook-write-coverage\.test\.mjs$/u,
];

test("c78-w3-design-companion-triage patch and notes exist and are non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
  assert.ok(statSync(NOTES).size > 0);
});

test("c78-w3-design-companion-triage patch touches all and only the 5 scoped files and excludes protected paths", () => {
  const patchText = readFileSync(PATCH, "utf8");
  const touched = [...patchText.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0);
  for (const path of touched) {
    assert.ok(ALLOWED.has(path), `unexpected file in patch: ${path}`);
    for (const re of PROTECTED_PATTERNS) assert.equal(re.test(path), false, `protected file in patch: ${path}`);
  }
  for (const required of ALLOWED) assert.ok(touched.includes(required), `missing scoped file in patch: ${required}`);
});

test("c78-w3-design-companion-triage patch carries AGY17-2 and AGY17-7 symbols", () => {
  const patchText = readFileSync(PATCH, "utf8");
  assert.match(patchText, /\+function discoverDesignCompanions\(/u);
  assert.match(patchText, /\+.*autoAttachedCompanions\b/u);
  assert.match(patchText, /\+export function isTriageReceiptAppend\(/u);
  assert.match(patchText, /\+export function stagedSecurityTriageReceiptsAdmitted\(/u);
});
