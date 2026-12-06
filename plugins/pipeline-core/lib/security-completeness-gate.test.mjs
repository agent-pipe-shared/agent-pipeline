// SPDX-License-Identifier: SUL-1.0
/**
 * security-completeness-gate.test.mjs -- unit tests for the extracted, standalone
 * `checkSecurityCompleteness` function (CYB-2I-0), one layer below the CLI-subprocess
 * regression suites `guard-push.test.mjs`/`guard-push-v2.test.mjs` (protected, unmodified;
 * see this module's own header comment for the full extraction rationale/provenance).
 *
 * Mirrors the INTENT of `guard-push-v2.test.mjs`'s PGV2-01/02/03/04/08/09 at the unit level
 * (calling the extracted function directly, no subprocess, no manifest/CLI plumbing), plus a
 * couple of extraction-specific cases (custom `envelopePath`/`verdictPath` parameterization,
 * envelope schema-shape validation) that only make sense to test now that the function takes
 * these as explicit parameters instead of closing over guard-push.mjs's module scope.
 *
 * Run:   node plugins/pipeline-core/lib/security-completeness-gate.test.mjs
 * Exit:  0 = all cases pass · 1 = at least one case failed.
 */
import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkSecurityCompleteness, resolveSecurityGateMode } from "./security-completeness-gate.mjs";

const HEAD = "a".repeat(40);
const TREE = "b".repeat(40);

function freshProjectDir() {
  return mkdtempSync(join(tmpdir(), "security-completeness-gate-"));
}

function writeEvidence(dir, relPath, obj) {
  const full = join(dir, relPath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, typeof obj === "string" ? obj : JSON.stringify(obj));
}

/** Schema-shaped v2 envelope fixture; mirrors guard-push-v2.test.mjs's `exactV2Envelope`. */
function exactV2Envelope({ commit = HEAD, tree = TREE, schema = "pipeline.security-evidence.v2", capabilities }) {
  return {
    schema,
    policy: { configurationSha256: "e".repeat(64) },
    input: { commit, tree, inputSha256: "f".repeat(64) },
    environment: { platform: process.platform, nodeVersion: process.version },
    capabilities: capabilities.map(
      ({ capabilityId, tool = "gitleaks", status = "PASS", classification = "clean", reason = null }) => ({
        capabilityId,
        tool: { name: tool, version: null },
        rulePack: { ref: `${tool}-default`, digest: null },
        status,
        classification,
        findings: [],
        coverage: {
          subject: "candidate-tree",
          exclusions: [],
          ignored: [],
          unsupportedScope: [],
          truncation: { truncated: false, scannedFileCount: null, totalEligibleFileCount: null },
          dataAge: { ageSeconds: 0, snapshotAt: null },
        },
        reason,
      }),
    ),
  };
}

/** Schema-shaped v2 verdict fixture; mirrors guard-push-v2.test.mjs's `exactV2Verdict`. */
function exactV2Verdict({ required, optional = [], capabilityOutcomes, blocking, offendingCapabilities }) {
  return {
    schema: "pipeline.security-verdict.v2",
    producedFrom: "pipeline.security-evidence.v2",
    exitAuthority: "v1-blocking-logic",
    note: "fixture",
    v1ExitCode: 0,
    plan: { required, optional, planDigest: "g".repeat(64), source: "fixture", resolvedPolicyDigest: "h".repeat(64) },
    capabilityOutcomes,
    verdict: { blocking, offendingCapabilities },
    controls: [],
  };
}

/** Writes a FRESH, BOUND, self-consistent v2 pair for one required capability at the given paths. */
function writePair(
  dir,
  {
    envelopePath = "evidence/security-latest.v2.json",
    verdictPath = "evidence/security-latest.v2.verdict.json",
    commit = HEAD,
    tree = TREE,
    capabilityId = "cap.secrets",
    tool = "gitleaks",
    status = "PASS",
    classification = "clean",
    outcome = "pass",
    blocking = false,
    offendingCapabilities = [],
  },
) {
  writeEvidence(dir, envelopePath, exactV2Envelope({ commit, tree, capabilities: [{ capabilityId, tool, status, classification }] }));
  writeEvidence(
    dir,
    verdictPath,
    exactV2Verdict({ required: [capabilityId], capabilityOutcomes: { [capabilityId]: outcome }, blocking, offendingCapabilities }),
  );
}

const dirsToClean = [];
function withProjectDir(fn) {
  const dir = freshProjectDir();
  dirsToClean.push(dir);
  return fn(dir);
}

test("fresh+bound+non-blocking pair is a pass (empty failure array)", () => {
  withProjectDir((dir) => {
    writePair(dir, {}); // default: cap.secrets PASS -> outcome pass -> blocking:false
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.deepStrictEqual(failures, []);
  });
});

test("fresh+bound+blocking verdict produces one failure line per offending capability", () => {
  withProjectDir((dir) => {
    writePair(dir, {
      status: "SKIPPED",
      classification: "binary_missing",
      outcome: "required-capability-missing",
      blocking: true,
      offendingCapabilities: [{ capabilityId: "cap.secrets", outcome: "required-capability-missing" }],
    });
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.deepStrictEqual(failures, [
      "evidence/security-latest.v2.verdict.json: required capability cap.secrets did not reach an accepted state (outcome=required-capability-missing)",
    ]);
  });
});

test("missing envelope AND verdict is fail-closed with both reasons reported", () => {
  withProjectDir((dir) => {
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.deepStrictEqual(failures, [
      "evidence/security-latest.v2.json missing",
      "evidence/security-latest.v2.verdict.json missing",
    ]);
  });
});

test("envelope bound to a different commit/tree than the caller-supplied source is NOT silently ignored", () => {
  withProjectDir((dir) => {
    const wrongCommit = "1".repeat(40);
    const wrongTree = "2".repeat(40);
    writeEvidence(dir, "evidence/security-latest.v2.json", exactV2Envelope({ commit: wrongCommit, tree: wrongTree, capabilities: [{ capabilityId: "cap.secrets", status: "PASS" }] }));
    writeEvidence(
      dir,
      "evidence/security-latest.v2.verdict.json",
      exactV2Verdict({ required: ["cap.secrets"], capabilityOutcomes: { "cap.secrets": "pass" }, blocking: false, offendingCapabilities: [] }),
    );
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.deepStrictEqual(failures, [
      "evidence/security-latest.v2.json: input commit does not match the pushed source",
      "evidence/security-latest.v2.json: input tree does not match the pushed source",
    ]);
  });
});

test("a falsy `tree` parameter always fails the tree-binding check (caller-resolution-failure case)", () => {
  withProjectDir((dir) => {
    writePair(dir, {});
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: null });
    assert.deepStrictEqual(failures, ["evidence/security-latest.v2.json: input tree does not match the pushed source"]);
  });
});

test('the {"invalid","execution-unavailable"} ERROR-status outcome pair is tolerated in the consistency check', () => {
  withProjectDir((dir) => {
    // Fresh envelope: ERROR status, no `raw` field in the persisted schema -> reconstruction
    // always recomputes "execution-unavailable". Persisted verdict says "invalid" (what the
    // ORIGINAL run, which saw a non-null `raw`, actually computed) -- must be tolerated, not
    // reported as a stale/mismatched pair, and the reported outcome label must be the PERSISTED
    // one ("invalid"), not the recomputed one.
    writePair(dir, {
      status: "ERROR",
      classification: "unspecified",
      outcome: "invalid",
      blocking: true,
      offendingCapabilities: [{ capabilityId: "cap.secrets", outcome: "invalid" }],
    });
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.deepStrictEqual(failures, [
      "evidence/security-latest.v2.verdict.json: required capability cap.secrets did not reach an accepted state (outcome=invalid)",
    ]);
  });
});

test("a genuine outcome mismatch OUTSIDE the invalid/execution-unavailable pair is caught as stale/mismatched, not tolerated", () => {
  withProjectDir((dir) => {
    // Persisted capabilityOutcomes LIES: claims "unsupported" for a required, SKIPPED,
    // non-special-classification capability whose fresh envelope actually recomputes to
    // "required-capability-missing". Neither outcome is in the tolerated pair.
    writePair(dir, {
      status: "SKIPPED",
      classification: "binary_missing",
      outcome: "unsupported",
      blocking: true,
      offendingCapabilities: [{ capabilityId: "cap.secrets", outcome: "unsupported" }],
    });
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.deepStrictEqual(failures, [
      "evidence/security-latest.v2.verdict.json: verdict is not consistent with evidence/security-latest.v2.json's capability records (stale or mismatched pair)",
    ]);
  });
});

test("custom envelopePath/verdictPath parameters are honored, both for reading and for failure-message text", () => {
  withProjectDir((dir) => {
    const envelopePath = "evidence/candidate/security-latest.v2.json";
    const verdictPath = "evidence/candidate/security-latest.v2.verdict.json";
    writePair(dir, { envelopePath, verdictPath }); // default: pass, non-blocking
    const passFailures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE, envelopePath, verdictPath });
    assert.deepStrictEqual(passFailures, []);

    // Default-path read must NOT see the custom-path pair (proves paths are not hard-coded).
    const defaultPathFailures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.deepStrictEqual(defaultPathFailures, [
      "evidence/security-latest.v2.json missing",
      "evidence/security-latest.v2.verdict.json missing",
    ]);
  });
});

test("envelope schema-shape validation failure (e.g. wrong schema string) is reported and reuses the real validator", () => {
  withProjectDir((dir) => {
    writeEvidence(
      dir,
      "evidence/security-latest.v2.json",
      exactV2Envelope({ schema: "pipeline.security-evidence.v1", capabilities: [{ capabilityId: "cap.secrets", status: "PASS" }] }),
    );
    writeEvidence(
      dir,
      "evidence/security-latest.v2.verdict.json",
      exactV2Verdict({ required: ["cap.secrets"], capabilityOutcomes: { "cap.secrets": "pass" }, blocking: false, offendingCapabilities: [] }),
    );
    const failures = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
    assert.ok(
      failures.some((f) => f.startsWith("evidence/security-latest.v2.json: envelope schema is invalid")),
      `expected an envelope-schema-invalid failure line, got: ${JSON.stringify(failures)}`,
    );
  });
});

// NVA-SECGATE-1: pins the shared absent-key default this module now exports, so a future
// change reintroducing a divergent default here would fail THIS suite even if
// security-scan.test.mjs's own end-to-end pinning test were somehow not run.
test("resolveSecurityGateMode: an ABSENT gates.security key resolves to \"blocking\" (never permissive by default)", () => {
  assert.equal(resolveSecurityGateMode(null), "blocking");
  assert.equal(resolveSecurityGateMode(undefined), "blocking");
  assert.equal(resolveSecurityGateMode({}), "blocking");
  assert.equal(resolveSecurityGateMode({ gates: {} }), "blocking");
  assert.equal(resolveSecurityGateMode({ gates: { security: {} } }), "blocking");
});

test("resolveSecurityGateMode: an explicit gates.security.mode is honored unchanged", () => {
  assert.equal(resolveSecurityGateMode({ gates: { security: { mode: "warn" } } }), "warn");
  assert.equal(resolveSecurityGateMode({ gates: { security: { mode: "off" } } }), "off");
  assert.equal(resolveSecurityGateMode({ gates: { security: { mode: "blocking" } } }), "blocking");
});

// C68 D6 (A14/X7): a medium DOM-injection-sink finding stays below the block threshold and needs a triage receipt (finding id, decision
// accepted-with-reason or fixed, reason text) recorded by the sanctioned writer; an untriaged one is an open item, never a failure line.
const DOM_RULE = "pipeline-default-dom-injection-sink";
const domFinding = (overrides = {}) => ({ tool: "semgrep", severity: "medium", rule: DOM_RULE, path: "src/view.js", line: 12, msg: "innerHTML sink", ...overrides });
function triageProject(findings) {
  const dir = freshProjectDir();
  dirsToClean.push(dir);
  writeEvidence(dir, "evidence/security-latest.json", { schema: "pipeline.security-evidence.v1", findings, scanners: [] });
  return dir;
}

test("C68 D6 TR-1 an untriaged medium DOM-sink finding is an open item naming its id, place and the sanctioned recording command; the check result is unchanged", async () => {
  const { securityTriageOpenItems } = await import("./security-completeness-gate.mjs");
  const { securityFindingId } = await import("./security-triage-receipt.mjs");
  const dir = triageProject([domFinding(), domFinding({ rule: "pipeline-default-some-other-rule", line: 3 }), domFinding({ severity: "high", line: 99 })]);
  const open = securityTriageOpenItems({ projectDir: dir });
  // C71 H (ADR-0093 addendum 2026-11-29, Decision 1; AC-264 binding): the receipt class widened from the DOM-sink rule to every finding at medium or above, so the
  // other medium rule and the high finding are now open items too. The case keeps what it always pinned (id, place, recording command, commit sentence).
  assert.equal(open.length, 3, "the DOM-sink finding, the other medium rule and the high finding all need a receipt");
  const mine = open.find((entry) => entry.includes(securityFindingId(domFinding())));
  assert.ok(mine, open.join("\n"));
  assert.ok(open.some((entry) => entry.includes(securityFindingId(domFinding({ rule: "pipeline-default-some-other-rule", line: 3 })))), "the other medium rule is open");
  assert.ok(open.some((entry) => entry.includes(securityFindingId(domFinding({ severity: "high", line: 99 })))), "the high finding is open");
  open.splice(0, open.length, mine);
  assert.ok(open[0].includes("src/view.js") && open[0].includes(DOM_RULE), open[0]);
  assert.match(open[0], /security-scan\.mjs .*--record-triage sf-[0-9a-f]{16} --decision accepted-with-reason --reason "<why it is acceptable>"/u);
  assert.ok(!open[0].includes("|"), "no bare pipe a shell would read as a pipeline when the command is pasted");
  assert.match(open[0], /commit project\/security-triage-receipts\.json/u);
  assert.deepEqual(securityTriageOpenItems({ projectDir: freshProjectDir() }), [], "no evidence, nothing to triage");
});

test("C68 D6 TR-2 the sanctioned writer records accepted-with-reason or fixed with the reason text; each closes only its own finding", async () => {
  const { securityTriageOpenItems } = await import("./security-completeness-gate.mjs");
  const { recordTriageReceipt, readTriageReceipts, securityFindingId, SECURITY_TRIAGE_RECEIPTS_PATH } = await import("./security-triage-receipt.mjs");
  const dir = triageProject([domFinding(), domFinding({ line: 40 })]);
  const first = recordTriageReceipt({ root: dir, findingId: securityFindingId(domFinding()), decision: "accepted-with-reason", reason: "the value is a constant from our own bundle" });
  assert.equal(first.decision, "accepted-with-reason");
  assert.equal(securityTriageOpenItems({ projectDir: dir }).length, 1, "the second finding (another line) is still untriaged");
  recordTriageReceipt({ root: dir, findingId: securityFindingId(domFinding({ line: 40 })), decision: "fixed", reason: "replaced by textContent in the same change" });
  assert.deepEqual(securityTriageOpenItems({ projectDir: dir }), []);
  const stored = JSON.parse(readFileSync(join(dir, SECURITY_TRIAGE_RECEIPTS_PATH), "utf8"));
  assert.equal(stored.schema, "pipeline.security-triage-receipts.v1");
  assert.deepEqual(stored.receipts.map((entry) => [entry.decision, entry.reason]), [["accepted-with-reason", "the value is a constant from our own bundle"], ["fixed", "replaced by textContent in the same change"]]);
  assert.equal(readTriageReceipts(dir).receipts.length, 2);
});

test("C68 D6 TR-3 the writer refuses an unknown decision, an empty or oversized reason, a malformed or unknown finding id and writes nothing", async () => {
  const { recordTriageReceipt, securityFindingId, SECURITY_TRIAGE_RECEIPTS_PATH } = await import("./security-triage-receipt.mjs");
  const dir = triageProject([domFinding()]);
  const id = securityFindingId(domFinding());
  const refused = (input, code) => assert.throws(() => recordTriageReceipt({ root: dir, findingId: id, decision: "accepted-with-reason", reason: "why", ...input }), (error) => error.code === code, code);
  refused({ decision: "ignore" }, "TRIAGE-DECISION");
  refused({ reason: "   " }, "TRIAGE-REASON");
  refused({ reason: "x".repeat(2001) }, "TRIAGE-REASON");
  refused({ findingId: "not-an-id" }, "TRIAGE-FINDING-ID");
  refused({ findingId: `sf-${"0".repeat(16)}` }, "TRIAGE-UNKNOWN-FINDING");
  assert.throws(() => readFileSync(join(dir, SECURITY_TRIAGE_RECEIPTS_PATH), "utf8"), /ENOENT/u);
});

test("C68 D6 TR-4 a hand-written or malformed receipt file triages nothing: the finding stays an open item", async () => {
  const { securityTriageOpenItems } = await import("./security-completeness-gate.mjs");
  const { securityFindingId, SECURITY_TRIAGE_RECEIPTS_PATH } = await import("./security-triage-receipt.mjs");
  const dir = triageProject([domFinding()]);
  const id = securityFindingId(domFinding());
  for (const body of ["not json", JSON.stringify({ schema: "other", receipts: [{ findingId: id, decision: "fixed", reason: "r" }] }), JSON.stringify({ schema: "pipeline.security-triage-receipts.v1", receipts: [{ findingId: id, decision: "ignore", reason: "r" }, { findingId: id, decision: "fixed", reason: " " }] })]) {
    writeEvidence(dir, SECURITY_TRIAGE_RECEIPTS_PATH, body);
    assert.equal(securityTriageOpenItems({ projectDir: dir }).length, 1, body);
  }
});

// ---- C71 H (W3/W4, ADR-0093 addendum 2026-11-29; AC-264 binding, PRD and Spec unchanged) ---------------------------------------------------
// Every finding at medium or above that the feature introduced needs a triage receipt before the acceptance freeze; until then the verdict is PASS-PENDING-TRIAGE.
const fiveMediums = () => [
  domFinding(),
  { tool: "semgrep", severity: "medium", rule: "pipeline-default-sql-string-build", path: "src/db.js", line: 7, msg: "string-built query" },
  { tool: "semgrep", severity: "medium", rule: "pipeline-default-weak-hash", path: "src/hash.js", line: 3, msg: "md5" },
  { tool: "semgrep", severity: "medium", rule: "pipeline-default-open-redirect", path: "src/redirect.js", line: 21, msg: "redirect" },
  { tool: "semgrep", severity: "medium", rule: "pipeline-default-insecure-random", path: "src/token.js", line: 9, msg: "Math.random" },
];

test("C71 H TH-1 five medium Semgrep findings of which one is a DOM sink: all five are open items, none is the DOM sink only", async () => {
  const { securityTriageOpenItems } = await import("./security-completeness-gate.mjs");
  const { triageRequiredFindings } = await import("./security-triage-receipt.mjs");
  const findings = fiveMediums();
  const dir = triageProject(findings);
  assert.equal(triageRequiredFindings(findings).length, 5);
  const open = securityTriageOpenItems({ projectDir: dir });
  assert.equal(open.length, 5, open.join("\n"));
  for (const finding of findings) assert.ok(open.some((entry) => entry.includes(finding.rule) && entry.includes(finding.path)), `${finding.rule} is named`);
});

test("C71 H TH-2 the scanners are an allow-list (semgrep, trivy, osv-scanner) at medium or above; gitleaks, license-check, low and info never need a receipt", async () => {
  const { triageRequiredFindings } = await import("./security-triage-receipt.mjs");
  const base = { rule: "r", path: "p", line: 1, msg: "m" };
  const needs = [{ tool: "semgrep", severity: "medium" }, { tool: "trivy", severity: "medium" }, { tool: "osv-scanner", severity: "medium" }, { tool: "osv-scanner", severity: "high" }, { tool: "trivy", severity: "critical" }];
  const never = [{ tool: "gitleaks", severity: "medium" }, { tool: "gitleaks", severity: "high" }, { tool: "license-check", severity: "high" }, { tool: "semgrep", severity: "low" }, { tool: "trivy", severity: "info" }, { tool: "osv-scanner", severity: "low" }];
  assert.equal(triageRequiredFindings(needs.map((entry) => ({ ...base, ...entry }))).length, needs.length);
  assert.deepEqual(triageRequiredFindings(never.map((entry) => ({ ...base, ...entry }))), []);
  assert.deepEqual(triageRequiredFindings(null), []);
});

test("C71 H TH-3 a finding the applied baseline names as existing needs no receipt; an unavailable baseline exempts nothing; Trivy existing entries are counted per rule and path", async () => {
  const { triageRequiredFindings } = await import("./security-triage-receipt.mjs");
  const semgrep = (line) => ({ tool: "semgrep", severity: "high", rule: "pipeline-default-sql", path: "src/db.js", line, msg: "m" });
  const trivy = (line) => ({ tool: "trivy", severity: "high", rule: "DS-0002", path: "Dockerfile", line, msg: "m" });
  const findings = [semgrep(7), semgrep(8), trivy(1), trivy(2), trivy(3)];
  const applied = { status: "applied", existing: [{ rule: "pipeline-default-sql", path: "src/db.js", line: 7, severity: "high" }] };
  assert.deepEqual(triageRequiredFindings(findings, { semgrepBaseline: applied }).filter((f) => f.tool === "semgrep").map((f) => f.line), [8], "only the new Semgrep finding needs a receipt");
  assert.equal(triageRequiredFindings(findings, { semgrepBaseline: { ...applied, status: "unavailable" } }).filter((f) => f.tool === "semgrep").length, 2);
  const trivyApplied = { status: "applied", existing: [{ rule: "DS-0002", path: "Dockerfile", line: null, severity: "high" }, { rule: "DS-0002", path: "Dockerfile", line: null, severity: "high" }] };
  assert.equal(triageRequiredFindings(findings, { trivyBaseline: trivyApplied }).filter((f) => f.tool === "trivy").length, 1, "two existing entries exempt two of three");
  assert.equal(triageRequiredFindings(findings, {}).length, 5);
});

test("C71 H TH-4 the evidence's baseline record is honoured end to end: an existing Semgrep finding is not an open item", async () => {
  const { securityTriageOpenItems } = await import("./security-completeness-gate.mjs");
  const dir = freshProjectDir();
  dirsToClean.push(dir);
  const existing = { tool: "semgrep", severity: "high", rule: "pipeline-default-sql", path: "src/old.js", line: 4, msg: "m" };
  writeEvidence(dir, "evidence/security-latest.json", { schema: "pipeline.security-evidence.v1", findings: [existing, domFinding()], scanners: [],
    execution: { semgrepBaseline: { status: "applied", existing: [{ rule: existing.rule, path: existing.path, line: 4, severity: "high" }] } } });
  const open = securityTriageOpenItems({ projectDir: dir });
  assert.equal(open.length, 1);
  assert.ok(open[0].includes(DOM_RULE) && !open[0].includes("src/old.js"), open[0]);
});

test("C71 H TH-5 the verdict is PASS-PENDING-TRIAGE with the open count and the triage command until every finding has a receipt, then PASS", async () => {
  const { securityTriageVerdict } = await import("./security-completeness-gate.mjs");
  const { recordTriageReceipt, securityFindingId } = await import("./security-triage-receipt.mjs");
  const findings = fiveMediums();
  const dir = triageProject(findings);
  const pending = securityTriageVerdict({ projectDir: dir });
  assert.equal(pending.verdict, "PASS-PENDING-TRIAGE");
  assert.equal(pending.openCount, 5);
  assert.match(pending.message, /^PASS-PENDING-TRIAGE: 5 /u);
  assert.match(pending.message, /--record-triage sf-[0-9a-f]{16} --decision accepted-with-reason/u);
  assert.equal(pending.items.length, 5);
  for (const [index, finding] of findings.entries()) {
    recordTriageReceipt({ root: dir, findingId: securityFindingId(finding), decision: index === 0 ? "fixed" : "accepted-with-reason", reason: `reason ${index}` });
    assert.equal(securityTriageVerdict({ projectDir: dir }).openCount, 4 - index);
  }
  const done = securityTriageVerdict({ projectDir: dir });
  assert.deepEqual([done.verdict, done.openCount, done.items], ["PASS", 0, []]);
  assert.equal(securityTriageVerdict({ projectDir: freshProjectDir() }).verdict, "PASS", "no evidence, nothing to triage");
});

test("C71 H TH-6 gitleaks is never triaged and a receipt leaves the completeness check unchanged: the writer refuses a gitleaks id, the check does not read receipts", async () => {
  const { recordTriageReceipt, securityFindingId } = await import("./security-triage-receipt.mjs");
  const { securityTriageVerdict } = await import("./security-completeness-gate.mjs");
  const secret = { tool: "gitleaks", severity: "high", rule: "generic-api-key", path: "src/key.js", line: 2, msg: "secret" };
  const high = { tool: "semgrep", severity: "high", rule: "pipeline-default-sql", path: "src/db.js", line: 7, msg: "m" };
  const dir = triageProject([secret, high]);
  assert.throws(() => recordTriageReceipt({ root: dir, findingId: securityFindingId(secret), decision: "accepted-with-reason", reason: "ok" }), (error) => error.code === "TRIAGE-UNKNOWN-FINDING");
  const before = checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE });
  recordTriageReceipt({ root: dir, findingId: securityFindingId(high), decision: "accepted-with-reason", reason: "ok" });
  assert.deepEqual(checkSecurityCompleteness({ projectDir: dir, commit: HEAD, tree: TREE }), before, "a receipt changes nothing about the completeness check or the scan's blocking verdict");
  assert.equal(securityTriageVerdict({ projectDir: dir }).verdict, "PASS", "the gitleaks finding is not a triage item; it blocks in the scan");
});

test("C71 H TH-7 the receipts of the acceptance card are listed with finding id, rule, path, decision and reason, joined from the evidence", async () => {
  const { triageReceiptRows, recordTriageReceipt, securityFindingId } = await import("./security-triage-receipt.mjs");
  const findings = fiveMediums();
  const dir = triageProject(findings);
  assert.deepEqual(triageReceiptRows(dir), []);
  // An older receipt (written first) whose finding is no longer in the evidence (an earlier feature) is listed AFTER the current ones, with no rule and path.
  recordTriageReceipt({ root: dir, findingId: securityFindingId(findings[2]), decision: "fixed", reason: "an earlier feature" });
  recordTriageReceipt({ root: dir, findingId: securityFindingId(findings[1]), decision: "accepted-with-reason", reason: "parameters are bound" });
  recordTriageReceipt({ root: dir, findingId: securityFindingId(findings[0]), decision: "fixed", reason: "textContent now" });
  writeEvidence(dir, "evidence/security-latest.json", { schema: "pipeline.security-evidence.v1", findings: findings.filter((_, index) => index !== 2), scanners: [] });
  assert.deepEqual(triageReceiptRows(dir), [
    { findingId: securityFindingId(findings[1]), rule: "pipeline-default-sql-string-build", path: "src/db.js", decision: "accepted-with-reason", reason: "parameters are bound" },
    { findingId: securityFindingId(findings[0]), rule: DOM_RULE, path: "src/view.js", decision: "fixed", reason: "textContent now" },
    { findingId: securityFindingId(findings[2]), rule: null, path: null, decision: "fixed", reason: "an earlier feature" },
  ]);
});

// W4: the receipt file is part of the accepted candidate. The shapes below are real Git fixtures through the real readers.
async function receiptRepo() {
  const { spawnSync } = await import("node:child_process");
  const dir = freshProjectDir();
  dirsToClean.push(dir);
  const git = (...args) => { const result = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }); return result.stdout.trim(); };
  const commit = (message, files) => { for (const [path, body] of Object.entries(files)) writeEvidence(dir, path, body); git("add", "-A"); git("commit", "-q", "-m", message); return git("rev-parse", "HEAD"); };
  git("init", "-q");
  return { dir, git, commit };
}
const receiptsBody = `${JSON.stringify({ schema: "pipeline.security-triage-receipts.v1", receipts: [{ findingId: `sf-${"1".repeat(16)}`, decision: "fixed", reason: "r", recordedAt: "2026-11-29T00:00:00.000Z" }] })}\n`;

test("C71 H TH-8 the Critic carry accepts an accepted candidate whose receipts were written before the reviewed commit", async () => {
  const { decideCriticEvidenceCarry } = await import("./critic-evidence-carry.mjs");
  const repo = await receiptRepo();
  const reviewed = repo.commit("code and receipts, reviewed together", { "src/a.js": "export const a = 1;\n", "project/security-triage-receipts.json": receiptsBody });
  const accepted = repo.commit("documentation after the review", { "docs/note.md": "# note\n" });
  const decision = decideCriticEvidenceCarry({ repoRoot: repo.dir, reviewedCommit: reviewed, candidateCommit: accepted });
  assert.equal(decision.carried, true, JSON.stringify(decision));
});

// The W4 shape itself: the triage commit lies BETWEEN the reviewed commit and the acceptance (triage before the freeze). C71 H2 admits that path in lib/critic-evidence-carry.mjs when the added rows
// name findings of the scan evidence, so the case is a normal one now. Its fixture gained the scan evidence the rule reads (the receipt must name a finding of it: the old fixture's id named none).
test("C71 H TH-9 the Critic carry accepts a triage commit between the reviewed commit and the acceptance", async () => {
  const { decideCriticEvidenceCarry } = await import("./critic-evidence-carry.mjs");
  const { securityFindingId } = await import("./security-triage-receipt.mjs");
  const repo = await receiptRepo();
  const finding = { tool: "semgrep", severity: "medium", rule: "pipeline-default-sql-string-build", path: "src/db.js", line: 7, msg: "m" };
  const reviewed = repo.commit("code", { "src/a.js": "export const a = 1;\n", "evidence/security-latest.json": `${JSON.stringify({ schema: "pipeline.security-evidence.v1", findings: [finding], scanners: [] })}\n` });
  const accepted = repo.commit("triage before the acceptance", { "project/security-triage-receipts.json": receiptsBody.replace(`sf-${"1".repeat(16)}`, securityFindingId(finding)) });
  const decision = decideCriticEvidenceCarry({ repoRoot: repo.dir, reviewedCommit: reviewed, candidateCommit: accepted });
  assert.equal(decision.carried, true, JSON.stringify(decision));
});

test("C71 H TH-10 the push reader's follow-up rule refuses a receipt change AFTER the accepted candidate: the receipts belong to the candidate, not to the close's follow-up", async () => {
  const { authorizeAcceptedCandidateFollowUp } = await import("./accepted-candidate-follow-up.mjs");
  const repo = await receiptRepo();
  const accepted = repo.commit("accepted candidate with receipts", { "src/a.js": "export const a = 1;\n", "project/security-triage-receipts.json": receiptsBody });
  const tip = repo.commit("a later triage", { "project/security-triage-receipts.json": receiptsBody.replace("fixed", "accepted-with-reason") });
  const refused = authorizeAcceptedCandidateFollowUp({ root: repo.dir, featureId: "demo-feature", acceptedCommit: accepted, deliveryTip: tip });
  assert.deepEqual([refused.ok, refused.code, refused.offending], [false, "ACCEPTED-FOLLOWUP-PATH-NOT-CLOSE-OWN", ["project/security-triage-receipts.json"]]);
});

test("C71 H TH-11 the push reader accepts the accepted candidate itself when the receipts were written before it: no follow-up commit is needed", async () => {
  const { authorizeAcceptedCandidateFollowUp } = await import("./accepted-candidate-follow-up.mjs");
  const repo = await receiptRepo();
  const accepted = repo.commit("accepted candidate with receipts", { "src/a.js": "export const a = 1;\n", "project/security-triage-receipts.json": receiptsBody });
  const tip = repo.commit("the close's own record", { "specs/demo-feature/result.md": "# result\n" });
  const decision = authorizeAcceptedCandidateFollowUp({ root: repo.dir, featureId: "demo-feature", acceptedCommit: accepted, deliveryTip: tip });
  assert.equal(decision.ok, true, JSON.stringify(decision));
});

test("CLD18-8 securityTriageOpenItems includes the guard-admitted --record-triage-file batch hint while preserving length and existing tokens", async () => {
  const { securityTriageOpenItems } = await import("./security-completeness-gate.mjs");
  const dir = triageProject([domFinding(), domFinding({ line: 40 })]);
  const open = securityTriageOpenItems({ projectDir: dir });
  assert.equal(open.length, 2);
  for (const item of open) {
    assert.ok(item.includes('or batch via --record-triage-file scratch/triage.json (JSON array of {"id","decision","reason"})'), item);
    assert.match(item, /--record-triage sf-[0-9a-f]{16} --decision accepted-with-reason/u);
    assert.match(item, /commit project\/security-triage-receipts\.json/u);
    assert.equal(item.includes("|"), false);
  }
});

after(() => {
  for (const dir of dirsToClean) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* temp cleanup is best-effort */
    }
  }
});
