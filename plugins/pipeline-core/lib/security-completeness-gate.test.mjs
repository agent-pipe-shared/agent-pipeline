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
  assert.equal(open.length, 1, "one medium finding of the class; the other medium rule and the high finding are not the receipt class");
  assert.ok(open[0].includes(securityFindingId(domFinding())), open[0]);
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

after(() => {
  for (const dir of dirsToClean) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* temp cleanup is best-effort */
    }
  }
});
