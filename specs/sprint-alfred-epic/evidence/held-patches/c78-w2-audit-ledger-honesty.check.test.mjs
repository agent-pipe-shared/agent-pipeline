// SPDX-License-Identifier: SUL-1.0
// C78 W2-1 (AC-264): held-patch check for runner-correct pluginVersion (GF17-1a), honest audit/ledger completeness (GF17-1b),
// machine-readable feature audit index (GF17-7), and read-only usage-ledger admission (GF17-4b).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH_URL = new URL("./c78-w2-audit-ledger-honesty.patch", import.meta.url);
const NOTES_URL = new URL("./c78-w2-audit-ledger-honesty.notes.md", import.meta.url);
const SELF_URL = new URL("./c78-w2-audit-ledger-honesty.check.test.mjs", import.meta.url);
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const REQUIRED_FILES = [
  "plugins/pipeline-core/lib/audit-bundle.mjs",
  "plugins/pipeline-core/lib/run-audit-manifest.test.mjs",
  "plugins/pipeline-core/lib/usage-ledger-core.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs",
];
const PROTECTED_PATTERNS = [
  /^plugins\/pipeline-core\/reader-inputs\//u,
  /^plugins\/pipeline-core\/lib\/doc-reader-documentation-snapshot\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/guard-(?:git|testpath|testpath-override|gate-strength|push(?:-v2)?)\.test\.mjs$/u,
  /^harness\/scripts\/(?:verify\.mjs|pipeline-state\.test\.mjs)$/u,
  /^harness\/verify-suites\.json$/u,
  /^plugins\/pipeline-core\/hooks\/hooks\.json$/u,
  /^plugins\/pipeline-core\/lib\/(?:entrypoint|critical-human-proof-policy|public-core-origin-allowlist|self-application-attestation-gate)\.test\.mjs$/u,
  /^plugins\/pipeline-core\/hooks\/notebook-write-coverage\.test\.mjs$/u,
];

function sectionsByFile(patchText) {
  const parts = patchText.split(/^diff --git /mu).slice(1);
  const map = new Map();
  for (const part of parts) {
    const m = /^a\/(\S+) b\/(\S+)/u.exec(part);
    assert.ok(m, `malformed diff header: ${part.slice(0, 80)}`);
    assert.equal(m[1], m[2], `rename not expected in held patch: ${m[1]} -> ${m[2]}`);
    map.set(m[1], part);
  }
  return map;
}

test("C78 W2-1 held patch and notes exist, are non-empty, and stay within the 1000-line bound", () => {
  for (const url of [PATCH_URL, NOTES_URL, SELF_URL]) {
    assert.equal(existsSync(url), true);
    assert.ok(statSync(url).size > 0);
    const lines = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lines <= 1000, `file exceeds 1000-line bound (${lines} lines): ${url.pathname}`);
  }
});

test("C78 W2-1 held patch touches all and only the six scoped files and excludes protected paths", () => {
  const sections = sectionsByFile(readFileSync(PATCH_URL, "utf8"));
  assert.equal(sections.size, REQUIRED_FILES.length);
  for (const required of REQUIRED_FILES) {
    assert.ok(sections.has(required), `missing required file in patch: ${required}`);
  }
  for (const path of sections.keys()) {
    for (const re of PROTECTED_PATTERNS) {
      assert.equal(re.test(path), false, `forbidden/protected path in patch: ${path}`);
    }
  }
});

test("C78 W2-1 held patch implements GF17-1a, GF17-1b, GF17-7, and GF17-4b cleanly", () => {
  const sections = sectionsByFile(readFileSync(PATCH_URL, "utf8"));
  const auditBundle = sections.get("plugins/pipeline-core/lib/audit-bundle.mjs") ?? "";
  assert.match(auditBundle, /\+function ramPluginVersion\(runner = null\)/u);
  assert.match(auditBundle, /\.\.\/\.codex-plugin\/plugin\.json/u);
  assert.match(auditBundle, /\.\.\/plugin\.json/u);
  assert.match(auditBundle, /child-tokens-unobserved/u);
  assert.match(auditBundle, /phase-timings-unobserved/u);
  assert.match(auditBundle, /readiness-model-unobserved/u);
  assert.match(auditBundle, /\+export function buildFeatureAuditIndex\(manifest\)/u);

  const ledgerCore = sections.get("plugins/pipeline-core/lib/usage-ledger-core.mjs") ?? "";
  assert.match(ledgerCore, /child-tokens-unobserved/u);

  const catalogueCore = sections.get("plugins/pipeline-core/lib/guard/command-catalogue-core.mjs") ?? "";
  assert.match(catalogueCore, /--timeline/u);
  assert.match(catalogueCore, /--codex-rollout/u);
  assert.match(catalogueCore, /--antigravity-transcript/u);
  assert.match(catalogueCore, /safeContainedLedgerPath/u);

  const currentAuditBundle = readFileSync(new URL("../../../../plugins/pipeline-core/lib/audit-bundle.mjs", import.meta.url), "utf8");
  const flag = currentAuditBundle.includes("buildFeatureAuditIndex") ? "--reverse" : "--check";
  const args = flag === "--reverse" ? ["apply", "--reverse", "--check", fileURLToPath(PATCH_URL)] : ["apply", "--check", fileURLToPath(PATCH_URL)];
  const check = spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(check.status, 0, `git ${args.join(" ")} failed: ${check.stderr}`);
});
