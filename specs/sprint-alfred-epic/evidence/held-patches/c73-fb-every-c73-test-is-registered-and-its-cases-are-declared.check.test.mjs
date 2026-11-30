// SPDX-License-Identifier: SUL-1.0
// Check for the held patch c73-fb (every C73 test file is registered, every grown suite declares exactly the ids it emits). The patch is a delta on the c73-int2 head
// (998280c51), so it is NOT applied to the repository here: the file only reads the patch and asserts that it exists, is non-empty and touches nothing outside the named files.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const PATCH = fileURLToPath(new URL("./c73-fb-every-c73-test-is-registered-and-its-cases-are-declared.patch", import.meta.url));
const ALLOWED_FILES = new Set([
  "harness/verify-suites.json",
  "harness/scripts/verify.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.mjs",
  // the test files of the suites named in the case-completion pre-check (pin or emission follow-up only)
  "plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs",
  "plugins/pipeline-core/hooks/codex-session-start-hint.test.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs",
  "plugins/pipeline-core/lib/governance-scope.test.mjs",
  "plugins/pipeline-core/lib/guard/g23-read-help.test.mjs",
  "plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs",
  "plugins/pipeline-core/lib/guard/read-option-operands.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-stop-pair.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs",
  "plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/lib/pins/capability-inventory-checker-is-red-at-head.test.mjs",
]);
const ALLOWED_PREFIXES = ["harness/config/"];

const touchedFiles = () => {
  const text = readFileSync(PATCH, "utf8");
  return [...new Set([...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]))];
};

test("c73-fb: the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("c73-fb: the patch touches only the named files", () => {
  const touched = touchedFiles();
  assert.ok(touched.length > 0, "the patch names at least one file");
  const outside = touched.filter((path) => !ALLOWED_FILES.has(path) && !ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix)));
  assert.deepEqual(outside, [], `files outside the named set: ${outside.join(", ")}`);
});

test("c73-fb: the patch registers the eight C73 suites and declares the ids of the grown suites", () => {
  const text = readFileSync(PATCH, "utf8");
  for (const name of [
    "antigravity-pretool-guard-parallel-tests", "pretool-dispatch-latency-tests", "c73-wiring-follow-ups-tests", "c73-guard-follow-ups-tests",
    "native-goldfish-host-parallel-stops-tests", "source-checkout-gate-pin-tests", "security-triage-receipt-tests", "pipeline-state-approve-push-proof-path-tests",
  ]) assert.ok(text.includes(`+      "name": "${name}"`), `${name} is registered`);
  for (const id of ["G23C011", "ROPT022", "C73GF015", "NGPS4"]) assert.ok(text.includes(`"${id}"`), `${id} is declared`);
});
