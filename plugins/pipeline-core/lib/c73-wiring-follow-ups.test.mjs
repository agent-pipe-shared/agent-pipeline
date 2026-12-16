// SPDX-License-Identifier: SUL-1.0
// C73 G7c: helpers that earlier C73 slices landed are wired into the readbacks that need them (AC-264 is the closest accepted criterion).
// Items: (1) Codex prepare prints the host-commit wait command, (2) the transcript audit keeps child refusals, (3) G10a helpers are used by
// their readbacks, (4) the audit-bundle doc states the override proof exactly, (7) DBG-DEEP-TIER-UNJUSTIFIED. Items 5 (S4d forward) and 6 (R2 ignore
// seed) were already delivered in the clone and are pinned here only so they stay delivered.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, "..");
const source = (...parts) => readFileSync(join(PLUGIN, ...parts), "utf8");

test("G1: the Codex prepare answer carries the exact host-commit wait command, as the Claude route prints it", () => {
  const text = source("scripts", "codex-native-dispatch-prepare.mjs");
  assert.match(text, /import \{[^}]*hostCommitWaitCommand[^}]*\} from "\.\.\/lib\/native-goldfish-stop-outcome\.mjs"/u);
  assert.match(text, /hostCommitWaitCommand\(\{[^}]*dispatchId[^}]*after/u);
  assert.match(text, /status: "prepared"[^\n]*hostCommitWaitCommand/u);
});

test("G9a: the transcript audit keeps child-session refusals and child usage", () => {
  const text = source("scripts", "runner-transcript-recovery.mjs");
  const entry = /function childEntry\([^)]*\) \{[\s\S]*?\n\}/u.exec(text)?.[0] ?? "";
  assert.match(entry, /Object\.defineProperty\([^)]*"records"/u, "child records are carried non-enumerable");
  assert.match(text, /auditDigest\(runner, [^\n]*\{ fromLine, maxLines \},\s*Array\.isArray\(described\.childSessions\)[^\n]*\.records/u, "the 4th argument carries the child record sets");
  const children = /const children = Array\.isArray\(described\.childSessions\)[^\n]*\n[^\n]*/u.exec(text)?.[0] ?? "";
  assert.match(children, /usage: child\.usage/u);
});

// G7d: formatSecurityCoverageLine moved from scripts/security-scan-cli-support.mjs into lib/security-close-status.mjs (lib must not import scripts/) and the close readback uses it.
test("G7d: the security coverage line lives in lib, the script still re-exports the same function, lib imports no script", async () => {
  const lib = await import("./security-close-status.mjs");
  const script = await import("../scripts/security-scan-cli-support.mjs");
  assert.equal(typeof lib.formatSecurityCoverageLine, "function");
  assert.equal(script.formatSecurityCoverageLine, lib.formatSecurityCoverageLine, "the script keeps its export, as the same function");
  assert.doesNotMatch(source("lib", "security-close-status.mjs"), /from "\.\.\/scripts\//u);
  assert.doesNotMatch(source("lib", "close-quality-readback.mjs"), /from "\.\.\/scripts\//u);
});

test("G7d: the close readback says which scanners passed, were not applicable or are missing, before the scope note", async () => {
  const { closeQualityReadback } = await import("./close-quality-readback.mjs");
  const scan = JSON.stringify({ scanners: [{ tool: "semgrep", status: "PASS", classification: "success" }] });
  const verdict = JSON.stringify({ schema: "pipeline.security-verdict.v2", exitAuthority: "v1-blocking-logic", plan: { required: ["cap.sast"], optional: [] }, verdict: { blocking: false }, capabilityOutcomes: {}, controls: [],
    coverage: { passed: ["cap.sast"], notApplicable: ["cap.sca"], requiredCapabilityMissing: [{ capabilityId: "cap.secrets", tool: "gitleaks", reason: "not installed", why: "required" }], other: [] } });
  const readers = { exists: (p) => p.startsWith("evidence/security-latest"), listDir: () => [], readBytes: (p) => {
    if (p === "evidence/security-latest.json") return Buffer.from(scan);
    if (p === "evidence/security-latest.v2.verdict.json") return Buffer.from(verdict);
    throw new Error("absent");
  } };
  const row = closeQualityReadback({ featureId: "f", readers }).find((entry) => entry.id === "security-scan");
  assert.equal(row.status, "present");
  const line = "Security coverage -- passed: cap.sast; not applicable: cap.sca; skipped (tool unavailable): none; required but missing: cap.secrets";
  assert.ok(row.evidence.includes(line), row.evidence);
  assert.ok(row.evidence.indexOf(line) < row.evidence.indexOf("v2 verdict reporting only"), "the coverage line stands before the scope note");
  const bare = JSON.stringify({ schema: "pipeline.security-verdict.v2", exitAuthority: "v1-blocking-logic", plan: { required: ["cap.sast"], optional: [] }, verdict: { blocking: false }, capabilityOutcomes: {}, controls: [] });
  const noCoverage = closeQualityReadback({ featureId: "f", readers: { ...readers, readBytes: (p) => (p === "evidence/security-latest.v2.verdict.json" ? Buffer.from(bare) : readers.readBytes(p)) } }).find((entry) => entry.id === "security-scan");
  assert.doesNotMatch(noCoverage.evidence, /Security coverage/u, "no coverage record, no line");
});

test("G7d: the signing card groups standing dismissals per rule and file like the acceptance text; every id stays in the receipt file", async (t) => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const receipt = await import("./security-triage-receipt.mjs");
  const { signatureHandoverPurpose } = await import("./critical-action-approval-card.mjs");
  const root = mkdtempSync(join(tmpdir(), "g7d-card-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const findings = [3, 7, 11].map((line) => ({ tool: "semgrep", rule: "pipeline-default-dom-sink", severity: "high", path: "src/a.js", line }))
    .concat([{ tool: "semgrep", rule: "pipeline-default-sql", severity: "medium", path: "src/db.js", line: 9 }]);
  mkdirSync(join(root, "evidence"), { recursive: true });
  writeFileSync(join(root, "evidence", "security-latest.json"), JSON.stringify({ findings, execution: null }));
  const ids = findings.map((finding) => receipt.securityFindingId(finding));
  mkdirSync(join(root, "project"), { recursive: true });
  const rows = ids.map((findingId, index) => ({ findingId, decision: "accepted-with-reason", reason: index === 1 ? "second reason" : "bound parameters", recordedAt: "2026-11-30T10:00:00.000Z" }));
  writeFileSync(join(root, receipt.SECURITY_TRIAGE_RECEIPTS_PATH), JSON.stringify({ schema: receipt.SECURITY_TRIAGE_RECEIPT_SCHEMA, receipts: rows }));
  const card = receipt.triageReceiptRows(root, new Date("2026-12-01T00:00:00.000Z"));
  assert.equal(card.length, 2, "three dismissals of one rule and file are one row, the other rule its own");
  const grouped = card.find((entry) => entry.rule === "pipeline-default-dom-sink");
  assert.equal(grouped.path, "src/a.js");
  assert.equal(grouped.count, 3);
  assert.match(grouped.findingId, /^3x [0-9a-f]{12}$/u, "count and digest of the sorted ids");
  assert.match(grouped.reason, /bound parameters/u); assert.match(grouped.reason, /second reason/u);
  assert.equal(receipt.readTriageReceipts(root).receipts.length, 4, "no receipt is dropped from the file");
  const text = signatureHandoverPurpose({ kind: "feature-acceptance", language: "en", triageReceipts: card }).text;
  assert.match(text, /3x [0-9a-f]{12} pipeline-default-dom-sink src\/a\.js accepted-with-reason/u);
  assert.match(text, /\(2; finding/u, "the card counts rows, not receipts");
});

test("G7d: the Codex reference names that the Elephant runs the hostCommitWaitCommand after the child returns", () => {
  const happy = source("skills", "pipeline-start", "references", "happy-path.md");
  assert.match(happy, /hostCommitWaitCommand/u);
  const caps = JSON.parse(source("config", "runner-capabilities.json"));
  const carrier = caps.rows.find((entry) => entry.topic === "Dispatch carrier");
  assert.match(carrier.codex, /hostCommitWaitCommand/u);
  assert.ok(happy.includes(carrier.codex), "the happy-path table cell and the capability cell stay the same text");
});

test("G10a: the preflight and the governance diagnostic use the one scope status text", async () => {
  assert.match(source("lib", "pipeline-start-preflight-observe-core.mjs"), /governanceScopeStatusText/u);
  const { diagnoseGovernanceScope } = await import("../scripts/governance-scope-diagnose.mjs");
  const root = process.platform === "win32" ? "C:\\work" : "/work";
  const scope = { schema: "pipeline.governance-scope.v1", state: "inactive", root, scopeKey: null, repositoryKind: "git", provenance: { kind: "none", refs: [] }, diagnostics: [], requiresEnforcement: false, hintAllowed: true };
  const result = diagnoseGovernanceScope({ rootDir: root }, { observeGovernanceScopeFn: () => scope, governanceScopeFailureDiagnosticFn: () => null });
  assert.equal(result.status, "observed");
  assert.match(result.statusText, /not active for this folder/u);
});

test("G6: the audit-bundle doc says a signed override keeps its verified public proof", () => {
  const text = readFileSync(join(PLUGIN, "..", "..", "docs", "audit-bundles-technical.md"), "utf8");
  assert.ok((text.match(/override ledger/gu) ?? []).length >= 2, "both places name the override ledger proof");
  assert.doesNotMatch(text, /otherwise `PROOF-NOT-RETAINED-IN-CAPABILITY`\)/u);
});

test("S4d and R2 stay delivered: the delta skeleton answer forwards prefilled and newSincePreviousRound, the ignore seed carries the proof-wait marker", () => {
  assert.match(source("lib", "feature-package-registration.mjs"), /status: "delta-skeleton-written"[^\n]*newSincePreviousRound: written\.newSincePreviousRound, prefilled: written\.prefilled/u);
  assert.match(source("lib", "project-onboarding-v3-c34-1.mjs"), /"\/\.claude\/\.proof-wait-stop-\*\.json"/u);
});

// C74 W4a (AC-264 is the closest accepted criterion).
function inGitFolder(body) {
  const raw = mkdtempSync(join(tmpdir(), "c74-w4a-"));
  try {
    const root = realpathSync(raw);
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" }).status, 0);
    return body(root);
  } finally { rmSync(raw, { recursive: true, force: true }); }
}
const RMP = join(PLUGIN, "scripts", "repository-mode-promote.mjs");
const MARK = join(PLUGIN, "scripts", "onboarding-consent-mark.mjs");
const run = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

test("C74-W4A-RMP-HELP: --help prints the usage and exits 0; every other bad argument list keeps exit 2", () => {
  for (const flag of ["--help", "-h"]) {
    const help = run(RMP, [flag]);
    assert.equal(help.status, 0, `${flag}: ${help.stdout}${help.stderr}`);
    const printed = JSON.parse(help.stdout);
    assert.equal(printed.code, "RMP-USAGE");
    assert.match(printed.message, /--root <project-root> --to remote-tracked/u);
  }
  for (const args of [[], ["--bogus"], ["--help", "--root", "x"], ["--root", "/nonexistent-c74-w4a", "--to", "remote-tracked"]]) {
    const bad = run(RMP, args);
    assert.equal(bad.status, 2, `${args.join(" ")}: ${bad.stdout}`);
    assert.equal(JSON.parse(bad.stdout).code, "RMP-USAGE");
  }
});

test("C74-W4A-REOPEN: a recorded decline names the re-open route; following it reaches the consent question and a yes can be recorded", async () => {
  const { sanctionedOnboardingConsentMarkArgs } = await import("./guard/sanctioned-args-scripts.mjs");
  const { onboardingConsentQuestion } = await import("./onboarding-consent-scope.mjs");
  inGitFolder((root) => {
    const first = run(MARK, ["record", "--root", root, "--session-id", "onboarding", "--answer", "no", "--quote", "nein danke"]);
    assert.equal(first.status, 0, first.stderr);
    const declined = JSON.parse(first.stdout);
    assert.equal(declined.folder, "declined");
    const route = declined.reopen;
    assert.ok(route && typeof route === "object", "the decline record carries the re-open route");
    assert.match(route.when, /user's own later request/u);
    assert.equal(route.startAction.argv[0].endsWith("onboarding-init.mjs"), true);
    assert.deepEqual(route.startAction.argv.slice(1), ["--root", root]);
    assert.equal(route.consentQuestion.text, onboardingConsentQuestion({ language: "en" }).text, "the question is the one the preflight relays");
    assert.ok(route.consentQuestion.textByLanguage?.de, "and it exists in German too");
    const yes = route.consentRecordAction.argv;
    assert.equal(sanctionedOnboardingConsentMarkArgs(yes.slice(1), root), true, "the guard admits the carried yes command");
    const filled = yes.map((part) => part === "<the-user-answer-verbatim>" ? "ja, doch" : part);
    const recorded = run(filled[0], filled.slice(1));
    assert.equal(recorded.status, 0, recorded.stderr);
    assert.equal(JSON.parse(recorded.stdout).answer, "yes");
    const again = JSON.parse(run(MARK, ["record", "--root", root, "--session-id", "onboarding", "--answer", "no", "--quote", "nein danke"]).stdout);
    assert.equal(again.alreadyRecorded, true);
    assert.ok(again.reopen, "a repeated decline prints the route too");
  });
});

test("C74-W4A-REOPEN: the recovery reference and the decline status text name the route", () => {
  const recovery = source("skills", "pipeline-start", "references", "onboarding-recovery.md").replace(/\s+/gu, " ");
  assert.match(recovery, /Re-open route: only when the user themselves later ask to use the Pipeline in this folder, run the `reopen\.startAction` the decline record printed/u);
  assert.match(recovery, /relay `reopen\.consentQuestion` again/u);
});

test("DBG-DEEP-TIER-UNJUSTIFIED: a goldfish-deep package without a reserved class warns and names the implementor tier; never a refusal", async () => {
  const { deepTierWarnings } = await import("../scripts/dispatch-briefing.mjs");
  const unjustified = deepTierWarnings({ agentType: "goldfish-deep", modelWhy: "it is a big change" });
  assert.equal(unjustified.length, 1);
  assert.equal(unjustified[0].code, "DBG-DEEP-TIER-UNJUSTIFIED");
  assert.match(unjustified[0].message, /goldfish-implementor/u);
  assert.equal(deepTierWarnings({ agentType: "goldfish-deep" }).length, 1, "no rationale at all warns too");
  for (const why of ["design latitude: the shape of the API is open", "authors a new test suite", "verify authorship for the gate", "guardrail authorship", "hook authorship", "canon authorship", "class-high risk"]) {
    assert.deepEqual(deepTierWarnings({ agentType: "goldfish-deep", modelWhy: why }), [], why);
  }
  assert.deepEqual(deepTierWarnings({ agentType: "goldfish-implementor", modelWhy: "" }), []);
  assert.deepEqual(deepTierWarnings({ agentType: "goldfish-mechanic" }), []);
  // C114 Wave 2b: namespaced pipeline-core:goldfish-deep must not bypass DBG-DEEP-TIER-UNJUSTIFIED.
  const namespaced = deepTierWarnings({ agentType: "pipeline-core:goldfish-deep" });
  assert.equal(namespaced.length, 1);
  assert.equal(namespaced[0].code, "DBG-DEEP-TIER-UNJUSTIFIED");
  assert.deepEqual(deepTierWarnings({ agentType: "pipeline-core:goldfish-deep", modelWhy: "design latitude: custom renderer" }), []);
  assert.deepEqual(deepTierWarnings({ agentType: "pipeline-core:goldfish-implementor" }), []);
});

test("C114 Wave 2b: multiModuleSliceBundleWarnings warns when post-foundation package creates files across 2+ independent sibling modules, while vertical slice and dependent modules stay silent", async () => {
  const { multiModuleSliceBundleWarnings } = await import("../scripts/dispatch-briefing.mjs");
  const modules = [
    { id: "engine", ownedPaths: ["src/engine/**"], allowedDependencies: [] },
    { id: "clues", ownedPaths: ["src/clues/**"], allowedDependencies: ["engine"] },
    { id: "rings", ownedPaths: ["src/rings/**"], allowedDependencies: ["engine"] },
    { id: "battle", ownedPaths: ["src/battle/**"], allowedDependencies: ["engine"] },
    { id: "app", ownedPaths: ["src/app/**"], allowedDependencies: ["engine", "clues", "rings", "battle"] },
  ];
  const deps = { readPrdModules: () => ({ ok: true, modules }), integratedSliceIds: () => ["s1-foundation"] };
  const bundled = multiModuleSliceBundleWarnings("/fake", { newFiles: ["src/clues/index.mjs", "src/rings/index.mjs", "src/battle/index.mjs"] }, deps);
  assert.equal(bundled.length, 1);
  assert.equal(bundled[0].code, "DBG-MULTI-MODULE-SLICE-BUNDLE");
  assert.deepEqual(bundled[0].modules, ["battle", "clues", "rings"]);
  assert.match(bundled[0].message, /module-slice-proposal\.mjs/u);
  assert.match(bundled[0].message, /prepare-dispatch\.mjs wave/u);

  // Initial vertical slice (nothing integrated yet) stays silent.
  assert.deepEqual(multiModuleSliceBundleWarnings("/fake", { newFiles: ["src/clues/index.mjs", "src/rings/index.mjs"] }, { ...deps, integratedSliceIds: () => [] }), []);
  // Dependent modules (clues -> app) are not mutually independent siblings: stay silent.
  assert.deepEqual(multiModuleSliceBundleWarnings("/fake", { newFiles: ["src/clues/index.mjs", "src/app/main.mjs"] }, deps), []);
  // Existing-file Critic fix slice (no newFiles) stays silent.
  assert.deepEqual(multiModuleSliceBundleWarnings("/fake", { paths: ["src/clues/index.mjs", "src/rings/index.mjs"] }, deps), []);
  // Properly module-scoped package stays silent.
  assert.deepEqual(multiModuleSliceBundleWarnings("/fake", { module: "clues", newFiles: ["src/clues/a.mjs", "src/clues/b.mjs"] }, deps), []);
});
