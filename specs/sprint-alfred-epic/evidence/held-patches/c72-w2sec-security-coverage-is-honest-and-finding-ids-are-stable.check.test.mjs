// C72 W2-SEC check: the held patch exists and touches only the briefed security-scan, adapter, catalogue, carry, test and ADR files.
// It does not git-apply: the patch is a delta on the C72 wave-1 chain plus W2-R0 (see the notes file for the order).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const patchPath = fileURLToPath(new URL("./c72-w2sec-security-coverage-is-honest-and-finding-ids-are-stable.patch", import.meta.url));
const ALLOWED = new Set([
  "plugins/pipeline-core/scripts/security-scan.mjs",
  "plugins/pipeline-core/scripts/security-scan-cli-support.mjs",
  "plugins/pipeline-core/scripts/security-adapters/osv-scanner.mjs",
  "plugins/pipeline-core/scripts/security-adapters/semgrep.mjs",
  "plugins/pipeline-core/governance/security-controls/catalog.json",
  "governance/security-controls/catalog.json",
  "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
  "plugins/pipeline-core/scripts/security-scan.test.mjs",
  "plugins/pipeline-core/scripts/security-scan-v2-integration.test.mjs",
  "plugins/pipeline-core/scripts/security-scan-snapshot.test.mjs",
  "plugins/pipeline-core/scripts/security-adapters/osv-scanner.test.mjs",
  "plugins/pipeline-core/lib/critic-evidence-carry.test.mjs",
  "plugins/pipeline-core/lib/pins/security-evidence-is-path-free-and-ids-are-stable.test.mjs",
  "docs/adr/0093-a-semgrep-finding-blocks-only-when-the-feature-introduced-it.md",
]);

const patchFiles = () => [...readFileSync(patchPath, "utf8").matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gmu)].flatMap((m) => [m[1], m[2]]);

test("the patch exists and is non-empty", () => {
  assert.ok(readFileSync(patchPath, "utf8").length > 0);
});

test("the patch touches only the briefed files", () => {
  const files = patchFiles();
  assert.ok(files.length > 0, "the patch names files");
  for (const file of files) assert.ok(ALLOWED.has(file), `unexpected file in patch: ${file}`);
});

test("the patch carries the behaviour change, the shipped catalogue, the carry change, the pin and the ADR addendum", () => {
  const files = new Set(patchFiles());
  for (const required of [
    "plugins/pipeline-core/scripts/security-scan.mjs",
    "plugins/pipeline-core/scripts/security-scan-cli-support.mjs",
    "plugins/pipeline-core/scripts/security-adapters/osv-scanner.mjs",
    "plugins/pipeline-core/governance/security-controls/catalog.json",
    "plugins/pipeline-core/lib/critic-evidence-carry.mjs",
    "plugins/pipeline-core/lib/pins/security-evidence-is-path-free-and-ids-are-stable.test.mjs",
    "docs/adr/0093-a-semgrep-finding-blocks-only-when-the-feature-introduced-it.md",
  ]) assert.ok(files.has(required), `the patch does not touch ${required}`);
});
