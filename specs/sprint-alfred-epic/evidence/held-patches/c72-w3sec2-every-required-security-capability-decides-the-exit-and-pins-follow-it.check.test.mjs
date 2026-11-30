// SPDX-License-Identifier: SUL-1.0
// C72 W3-SEC2 (criterion AC-264): the held patch exists, is non-empty and touches only the files of its write scope. It does not run `git apply`:
// the patch is a delta on the C72 wave-1 chain plus W2-R0, W2-RT1, W2-AW, W2-RT2, W2-K2, W2-SEC and W2-CL, so it applies only after those (the order is stated in the notes file).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c72-w3sec2-every-required-security-capability-decides-the-exit-and-pins-follow-it.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/scripts/security-scan-v2-integration.test.mjs",
  "plugins/pipeline-core/scripts/security-close-status.mjs",
  "plugins/pipeline-core/lib/semgrep-baseline.test.mjs",
  "plugins/pipeline-core/lib/trivy-baseline.test.mjs",
  "plugins/pipeline-core/lib/pins/security-scanner-failure-provenance.test.mjs",
  "plugins/pipeline-core/lib/pins/semgrep-console-coverage-note-has-no-test.test.mjs",
  "plugins/pipeline-core/lib/security-scanner-diagnostics.test.mjs",
  "plugins/pipeline-core/scripts/close-path-e2e.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/hooks/guard-push.test.mjs",
  "plugins/pipeline-core/lib/close-quality-readback.test.mjs",
]);

test("C72-SEC2 the held patch exists and is not empty", () => {
  const bytes = readFileSync(PATCH);
  assert.ok(bytes.length > 0, "the patch is empty");
  assert.match(bytes.toString("utf8"), /^diff --git /mu);
});

test("C72-SEC2 the held patch touches only the files of its write scope", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `the patch touches files outside its scope: ${outside.join(", ")}`);
});

test("C72-SEC2 the patch carries the exit decision and the cases of the open gap", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const path of ["plugins/pipeline-core/scripts/security-scan.mjs", "plugins/pipeline-core/scripts/security-scan-v2-integration.test.mjs"]) {
    assert.ok(text.includes(`diff --git a/${path} b/${path}`), `${path} is not in the patch`);
  }
  assert.match(text, /^\+test\("C46 open gap \(a\)/mu);
});
