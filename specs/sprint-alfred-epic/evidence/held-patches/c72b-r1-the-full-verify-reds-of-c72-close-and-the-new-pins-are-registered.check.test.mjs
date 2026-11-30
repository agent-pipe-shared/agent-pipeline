// SPDX-License-Identifier: SUL-1.0
// Delivery check of the held patch c72b-r1-the-full-verify-reds-of-c72-close-and-the-new-pins-are-registered (C72b slice R1, AC-264 is the closest existing accepted criterion).
// It proves the patch exists, is not empty and touches only the briefed files. It does NOT run `git apply` against the repository: the patch is a delta on top of the held patch
// c72b-r4-the-push-guard-reuses-a-docs-only-verify-and-guards-stop-at-their-budget (the clone base commit), so it applies only after that one (see the notes file for the order); the behaviour is
// pinned by the restated suites themselves and by harness/scripts/check-verify-suite-append.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const PATCH = join(HERE, "c72b-r1-the-full-verify-reds-of-c72-close-and-the-new-pins-are-registered.patch");
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/project-onboarding-v3.test.mjs",
  "plugins/pipeline-core/lib/windows-assurance-verify-registration.test.mjs",
  "harness/scripts/check-verify-suite-registration.test.mjs",
  "plugins/pipeline-core/lib/scoped-verify-registration.test.mjs",
  "plugins/pipeline-core/lib/hook-phase-cost.test.mjs",
  "plugins/pipeline-core/scripts/security-adapters/gitleaks.test.mjs",
  "plugins/pipeline-core/scripts/security-scan-large-inventory.test.mjs",
  ".gitleaksignore",
  "policies/control-placement.v1.json",
  "plugins/pipeline-core/scripts/control-placement.test.mjs",
  "plugins/pipeline-core/lib/pins/antigravity-global-refresh-recovers-and-installs-a-runner-view.test.mjs",
  "plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json",
  "plugins/pipeline-core/hooks/guard-gate-strength-gmw.test.mjs",
  "plugins/pipeline-core/scripts/repair-map.test.mjs",
  "plugins/pipeline-core/lib/pins/nongit-retirement-reader-calls-inaccessible-controller-helper.test.mjs",
  "harness/scripts/check-verify-case-completion.test.mjs",
  "harness/verify-suite-history-recovery.json",
  "harness/scripts/check-verify-suite-append.mjs",
  "harness/scripts/check-verify-suite-append.test.mjs",
  "harness/verify-suites.json",
  "plugins/pipeline-core/lib/pins/start-skill-fits-the-reattach-window.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/push-approval.md",
  "docs/runner-platform-conformance.md",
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
