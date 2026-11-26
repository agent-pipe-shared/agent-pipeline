// SPDX-License-Identifier: SUL-1.0
// Shape check for the held patch c66-tk-transient-lock-not-a-foreign-path.patch. The patch is a delta on top of c66-int,
// so it is NOT applied against the repository here; see the notes file for the required order.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH = fileURLToPath(new URL("./c66-tk-transient-lock-not-a-foreign-path.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.mjs",
  "plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-marker.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-marker.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch touches only the admission, finalizer and consent-marker files and their tests", () => {
  const text = readFileSync(PATCH, "utf8");
  const touched = [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(touched.length > 0, "no diff headers found");
  for (const path of touched) assert.ok(ALLOWED.has(path), `unexpected path in patch: ${path}`);
  for (const path of touched) assert.ok(!path.endsWith("hooks.json"), `a hook registration changed: ${path}`);
});
