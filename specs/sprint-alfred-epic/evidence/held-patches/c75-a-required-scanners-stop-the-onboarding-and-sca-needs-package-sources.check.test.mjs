// SPDX-License-Identifier: SUL-1.0
// C75 A (GW-17, AC-264 closest): the held patch exists, applies to this repository's HEAD, and touches only the briefed files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const PATCH_NAME = "c75-a-required-scanners-stop-the-onboarding-and-sca-needs-package-sources.patch";
const PATCH = resolve(import.meta.dirname, PATCH_NAME);
const ROOT = resolve(import.meta.dirname, "..", "..", "..", "..");
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/onboarding-init.mjs",
  "plugins/pipeline-core/scripts/onboarding-init.test.mjs",
  "plugins/pipeline-core/lib/onboarding-driver-output.mjs",
  "plugins/pipeline-core/scripts/toolchain-preflight.mjs",
  "plugins/pipeline-core/scripts/toolchain-preflight.test.mjs",
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan-cli-support.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/lib/sbom-close.mjs",
  "plugins/pipeline-core/lib/sbom-close.test.mjs",
  "plugins/pipeline-core/scripts/pipeline-state-c34-5.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.mjs",
  "plugins/pipeline-core/lib/onboarding-consent-scope.test.mjs",
  "plugins/pipeline-core/skills/pipeline-start/references/onboarding-recovery.md",
  "plugins/pipeline-core/scripts/project-onboarding-e2e.test.mjs",
  "plugins/pipeline-core/scripts/finish-feature.test.mjs",
  // The first GW-17 commit of the clone (55a834ee6) changes the close stop text; coordinator-confirmed addition to the briefed list.
  "plugins/pipeline-core/lib/close-own-output.mjs",
]);

test("the patch exists and is non-empty", () => {
  assert.ok(statSync(PATCH).size > 0);
});

test("the patch applies to the repository's HEAD (git apply --check)", () => {
  const result = spawnSync("git", ["apply", "--check", PATCH], { cwd: ROOT, encoding: "utf8", shell: false, timeout: 30_000 });
  assert.equal(result.status, 0, String(result.stderr));
});

test("the patch touches only the briefed files", () => {
  const result = spawnSync("git", ["apply", "--numstat", "-z", PATCH], { cwd: ROOT, encoding: "utf8", shell: false, timeout: 30_000 });
  assert.equal(result.status, 0, String(result.stderr));
  const files = String(result.stdout).split("\0").filter((entry) => entry !== "").map((entry) => entry.slice(entry.lastIndexOf("\t") + 1));
  assert.ok(files.length > 0, "the patch names at least one file");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file ${file}`);
});
