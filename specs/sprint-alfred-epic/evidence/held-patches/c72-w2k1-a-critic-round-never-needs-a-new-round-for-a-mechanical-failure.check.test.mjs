// SPDX-License-Identifier: SUL-1.0
// C72 W2-K1 (criterion AC-264): the held patch exists, is non-empty and touches only the files of its write scope. It does not run `git apply`:
// the patch is a delta on the C72 wave-1 chain plus W2-R0, so it applies only after those (the order is stated in the notes file).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c72-w2k1-a-critic-round-never-needs-a-new-round-for-a-mechanical-failure.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/critic-round.mjs",
  "plugins/pipeline-core/scripts/critic-round-cli.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer-cli-support.mjs",
  "plugins/pipeline-core/lib/session-critic-finalizer-read.mjs",
  "plugins/pipeline-core/lib/critic-session-result.mjs",
  "plugins/pipeline-core/lib/critic-packet-release.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.mjs",
  "plugins/pipeline-core/lib/critic-course-admission-support.mjs",
  "plugins/pipeline-core/lib/feature-package-registration.mjs",
  "plugins/pipeline-core/lib/dispatch-budget-notice.mjs",
  "plugins/pipeline-core/scripts/close-coordinator.mjs",
  "plugins/pipeline-core/scripts/dispatch-record-write.mjs",
  "plugins/pipeline-core/agents/critic.md",
  "plugins/pipeline-core/agents/critic-high-risk.md",
  "plugins/pipeline-core/hooks/hooks.json",
  "plugins/pipeline-core/hooks/critic-verdict-stop-check.mjs",
  "plugins/pipeline-core/hooks/critic-verdict-stop-check.test.mjs",
  "plugins/pipeline-core/hooks/hook-governance-scope.test.mjs",
  "plugins/pipeline-core/lib/critic-round.test.mjs",
  "plugins/pipeline-core/scripts/critic-split-merge.test.mjs",
  "plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs",
  "plugins/pipeline-core/lib/critic-course-admission.test.mjs",
  "plugins/pipeline-core/lib/critic-generic-batch.test.mjs",
  "plugins/pipeline-core/lib/pins/critic-round-recovery-walks-the-real-chain.test.mjs",
]);

test("C72-K1 the held patch exists and is not empty", () => {
  const bytes = readFileSync(PATCH);
  assert.ok(bytes.length > 0, "the patch is empty");
  assert.match(bytes.toString("utf8"), /^diff --git /mu);
});

test("C72-K1 the held patch touches only the files of its write scope", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0);
  const outside = [...new Set(touched)].filter((path) => !ALLOWED.has(path));
  assert.deepEqual(outside, [], `the patch touches files outside its scope: ${outside.join(", ")}`);
});

test("C72-K1 the patch carries the new stop check, its registration and the recovery mode of the round close", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const path of ["plugins/pipeline-core/hooks/critic-verdict-stop-check.mjs", "plugins/pipeline-core/hooks/hooks.json", "plugins/pipeline-core/lib/critic-round.mjs", "plugins/pipeline-core/scripts/critic-round-cli.mjs"]) {
    assert.ok(text.includes(`diff --git a/${path} b/${path}`), `${path} is not in the patch`);
  }
  assert.match(text, /^\+export function salvageCapturedReturn/mu);
});
