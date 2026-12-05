// SPDX-License-Identifier: SUL-1.0
// C78 W3-1 (AC-264): held-patch check for AGY17-4 (PLANNER_RESPONSE token aggregation),
// AGY17-5 (transient SDC-LOCK-HELD retry), AGY17-6 (compact Windows/POSIX shell rule),
// and AGY17-8 (Antigravity brain transcript admission in sanctionedUsageLedgerRunArgs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PATCH_URL = new URL("./c78-w3-agy-telemetry-lock.patch", import.meta.url);
const NOTES_URL = new URL("./c78-w3-agy-telemetry-lock.notes.md", import.meta.url);
const SELF_URL = new URL("./c78-w3-agy-telemetry-lock.check.test.mjs", import.meta.url);
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

const REQUIRED_FILES = [
  "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
  "plugins/pipeline-core/lib/guard/command-catalogue-core.mjs",
  "plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
  "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery-hosts.test.mjs",
  "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
  "plugins/pipeline-core/scripts/usage-ledger.test.mjs",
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

test("C78 W3-1 held patch, notes, and check test exist, are non-empty, and stay within the 1000-line bound", () => {
  for (const url of [PATCH_URL, NOTES_URL, SELF_URL]) {
    assert.equal(existsSync(url), true);
    assert.ok(statSync(url).size > 0);
    const lines = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lines <= 1000, `file exceeds 1000-line bound (${lines} lines): ${url.pathname}`);
  }
});

test("C78 W3-1 held patch touches all and only the eight scoped files and excludes protected paths", () => {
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

test("C78 W3-1 held patch implements AGY17-4, AGY17-5, AGY17-6, and AGY17-8 and checks cleanly against its base", () => {
  const sections = sectionsByFile(readFileSync(PATCH_URL, "utf8"));

  const recovery = sections.get("plugins/pipeline-core/scripts/runner-transcript-recovery.mjs") ?? "";
  assert.match(recovery, /PLANNER_RESPONSE/u);
  assert.match(recovery, /antigravity-planner-response/u);
  assert.match(recovery, /antigravity-turn-completed/u);

  const ledgerTests = sections.get("plugins/pipeline-core/scripts/usage-ledger.test.mjs") ?? "";
  assert.match(ledgerTests, /data\.total\.tokens/u);
  assert.match(ledgerTests, /roles\.main\.tokens/u);
  assert.match(ledgerTests, /roles\.critic\.tokens/u);

  const support2 = sections.get("plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs") ?? "";
  assert.match(support2, /SDC-LOCK-HELD/u);
  assert.match(support2, /deps\.softRefusals === undefined/u);
  assert.match(support2, /pause\(50\)/u);

  const briefingBuild = sections.get("plugins/pipeline-core/lib/dispatch-briefing-build.mjs") ?? "";
  assert.match(briefingBuild, /Windows\/POSIX shell rule:/u);

  const catalogueCore = sections.get("plugins/pipeline-core/lib/guard/command-catalogue-core.mjs") ?? "";
  assert.match(catalogueCore, /safeAntigravityBrainTranscriptPath/u);
  assert.match(catalogueCore, /isCredentialReadTarget/u);
  assert.match(catalogueCore, /isHostCredentialLocation/u);

  const currentCatalogue = readFileSync(new URL("../../../../plugins/pipeline-core/lib/guard/command-catalogue-core.mjs", import.meta.url), "utf8");
  const patchPath = fileURLToPath(PATCH_URL);
  if (currentCatalogue.includes("safeAntigravityBrainTranscriptPath")) {
    const rev = spawnSync("git", ["apply", "--reverse", "--check", patchPath], { cwd: REPO_ROOT, encoding: "utf8" });
    assert.equal(rev.status, 0, `git apply --reverse --check failed: ${rev.stderr}`);
  } else if (currentCatalogue.includes("safeContainedLedgerPath")) {
    const fwd = spawnSync("git", ["apply", "--check", patchPath], { cwd: REPO_ROOT, encoding: "utf8" });
    assert.equal(fwd.status, 0, `git apply --check failed: ${fwd.stderr}`);
  } else {
    const unstacked = [
      "plugins/pipeline-core/lib/dispatch-briefing-build.mjs",
      "plugins/pipeline-core/scripts/dispatch-briefing-support-2.mjs",
      "plugins/pipeline-core/scripts/dispatch-briefing.test.mjs",
      "plugins/pipeline-core/scripts/runner-transcript-recovery-hosts.test.mjs",
      "plugins/pipeline-core/scripts/runner-transcript-recovery.mjs",
    ].flatMap((rel) => ["--include", rel]);
    const partial = spawnSync("git", ["apply", "--check", ...unstacked, patchPath], { cwd: REPO_ROOT, encoding: "utf8" });
    assert.equal(partial.status, 0, `git apply --check on unstacked files failed: ${partial.stderr}`);
  }
});
