// SPDX-License-Identifier: SUL-1.0
// C72B-X1-A check: the held patch exists, is non-empty and touches only the files the slice may change.
// It does not run `git apply` against the repository: the patch is a delta on the held patch
// c72b-r4-the-push-guard-reuses-a-docs-only-verify-and-guards-stop-at-their-budget (see the notes for the order).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c72b-x1-a-codex-native-child-binds-its-thread-identity-and-a-stopped-slice-names-its-one-repair.patch", import.meta.url);
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/model-role-host-identity.mjs",
  "plugins/pipeline-core/lib/model-role-host-identity.test.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.mjs",
  "plugins/pipeline-core/scripts/model-role-bootstrap.test.mjs",
  "plugins/pipeline-core/lib/runner-transcript-recovery-cli-support.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-core.mjs",
  "plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs",
  "plugins/pipeline-core/lib/pins/codex-own-session-audit-export-missing.test.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs",
  "plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs",
]);

function patchedPaths() {
  const text = readFileSync(PATCH, "utf8");
  const paths = new Set();
  for (const line of text.split("\n")) {
    const match = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
    if (match) { paths.add(match[1]); paths.add(match[2]); }
  }
  return [...paths].sort();
}

test("C72B-X1-A: the held patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).isFile(), "the patch is a regular file");
  assert.ok(statSync(PATCH).size > 0, "the patch is not empty");
});

test("C72B-X1-A: the held patch touches only the files of the slice and changes the identity resolver", () => {
  const paths = patchedPaths();
  assert.ok(paths.length > 0, "the patch names at least one file");
  assert.deepEqual(paths.filter((path) => !ALLOWED.has(path)), [], "no file outside the slice's list");
  assert.ok(paths.includes("plugins/pipeline-core/lib/model-role-host-identity.mjs"), "the resolver is changed");
  assert.ok(paths.includes("plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs"), "the same-slice repair text is changed");
});
