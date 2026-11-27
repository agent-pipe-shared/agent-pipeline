// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c68-d6-security-verify-measurement (candidate 68, bundle D6, AC-249 is the closest existing accepted criterion).
// It proves the patch exists and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on the
// landed held patches c68-s7+c68-s1+c68-d1+c68-d2+c68-d3 and applies only after them (see the notes). The behaviour is pinned by the cases the patch adds to the
// Verify producer, close, semgrep adapter, security completeness gate, gitleaks repair, audit index/bundle, usage ledger and onboarding suites.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c68-d6-security-verify-measurement.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/verify-evidence-producer.mjs",
  "plugins/pipeline-core/scripts/security-close-check.mjs",
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3-c34-1.mjs",
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/security-adapters/semgrep.mjs",
  "plugins/pipeline-core/lib/security-completeness-gate.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/scripts/gitleaks-repair-ignore.mjs",
  "plugins/pipeline-core/scripts/audit-index.mjs",
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.mjs",
  "plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/scripts/security-adapters/semgrep.test.mjs",
  "plugins/pipeline-core/lib/security-completeness-gate.test.mjs",
  "plugins/pipeline-core/scripts/gitleaks-repair-ignore.cli.test.mjs",
  "plugins/pipeline-core/scripts/audit-index.test.mjs",
  "plugins/pipeline-core/lib/audit-bundle.test.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
]);

test("the held patch exists and is not empty", { timeout: 60000 }, () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the held patch touches only the briefed files", { timeout: 60000 }, () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `files outside the briefed set: ${outside.join(", ")}`);
});
