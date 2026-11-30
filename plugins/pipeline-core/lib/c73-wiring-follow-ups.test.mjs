// SPDX-License-Identifier: SUL-1.0
// C73 G7c: helpers that earlier C73 slices landed are wired into the readbacks that need them (AC-264 is the closest accepted criterion).
// Items: (1) Codex prepare prints the host-commit wait command, (2) the transcript audit keeps child refusals, (3) G10a helpers are used by
// their readbacks, (4) the audit-bundle doc states the override proof exactly, (7) DBG-DEEP-TIER-UNJUSTIFIED. Items 5 (S4d forward) and 6 (R2 ignore
// seed) were already delivered in the clone and are pinned here only so they stay delivered.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

// G10a close-quality-readback (formatSecurityCoverageLine) is NOT wired here: the function lives in scripts/security-scan-cli-support.mjs and lib must not import scripts/;
// it has to move into lib/security-close-status.mjs (owned by the G13 slice) first. Named as a follow-up in the notes.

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
});
