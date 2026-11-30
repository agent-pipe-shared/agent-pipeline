// SPDX-License-Identifier: SUL-1.0
// C72 W3-CL2 held-patch check (AC-264 is the closest existing accepted criterion; PRD and Spec unchanged): the patch exists, is not empty and touches only the files the slice may change.
// It deliberately runs no `git apply` against the repository: the patch is a delta on the C72 wave-1 chain plus every wave-2 slice and W3-SEC2, so it applies only after them
// (apply --check on the chain-applied integration clone: exit 0; on a checkout without the chain it does not apply, and that is expected).
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";

const PATCH = new URL("./c72-w3cl2-the-close-runs-once-on-windows-and-reconciles-every-open-minor.patch", import.meta.url);
const ALLOWED = [
  "plugins/pipeline-core/scripts/finish-feature.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  "plugins/pipeline-core/lib/close-own-output.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-1.mjs",
  "plugins/pipeline-core/lib/security-triage-receipt.mjs",
  "plugins/pipeline-core/lib/security-close-status.mjs",
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan-cli-support.mjs",
  "plugins/pipeline-core/scripts/security-scan-snapshot.test.mjs",
  "plugins/pipeline-core/scripts/security-scan-v2-integration.test.mjs",
  "plugins/pipeline-core/scripts/push-prepare.mjs",
  "plugins/pipeline-core/scripts/push-prepare.test.mjs",
  "plugins/pipeline-core/scripts/close-path-e2e.test.mjs",
  "plugins/pipeline-core/lib/pins/the-close-runs-once-on-windows.test.mjs",
];

test("the W3-CL2 patch exists and is not empty", () => {
  assert.ok(statSync(PATCH).size > 0, "the patch file is empty");
});

test("the W3-CL2 patch touches only the files the slice may change", () => {
  const touched = [...readFileSync(PATCH, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((match) => [match[1], match[2]]);
  assert.ok(touched.length > 0, "the patch names no file");
  assert.deepEqual([...new Set(touched)].filter((path) => !ALLOWED.includes(path)), [], "a file outside the briefed list is touched");
  assert.ok(touched.includes("plugins/pipeline-core/lib/close-own-output.mjs"), "the new close module is part of the patch");
  assert.ok(touched.includes("plugins/pipeline-core/lib/pins/the-close-runs-once-on-windows.test.mjs"), "the new pin is part of the patch");
});
