// C72 W2-RT2 check: the held patch exists and touches only the named files.
// It does not git-apply: the patch is a delta on the C72 wave-1 chain plus W2-R0 (apply those first).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c72-w2rt2-runtime-repairs-are-compact-and-every-fallback-is-named.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/session-power-address-repair.mjs",
  "plugins/pipeline-core/lib/session-power-address-repair.mjs",
  "plugins/pipeline-core/lib/session-authority-registry-part-1.mjs",
  "plugins/pipeline-core/lib/pipeline-start-preflight-observe-core.mjs",
  "plugins/pipeline-core/lib/sandbox-failure.mjs",
  "plugins/pipeline-core/scripts/invocation-preflight.mjs",
  "plugins/pipeline-core/lib/machine-plane.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.mjs",
  "plugins/pipeline-core/lib/native-goldfish-host-state.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/lib/session-power-address-repair.test.mjs",
  "plugins/pipeline-core/scripts/invocation-preflight.test.mjs",
  "plugins/pipeline-core/scripts/browser-evidence-preflight.test.mjs",
  "plugins/pipeline-core/lib/pins/runtime-repairs-print-compact-plans.test.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(readFileSync(patchPath, "utf8").length > 0);
});

test("the patch touches only the named files", () => {
  const files = [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});
