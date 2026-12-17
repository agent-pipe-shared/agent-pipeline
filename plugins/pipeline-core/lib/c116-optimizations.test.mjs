// SPDX-License-Identifier: SUL-1.0
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { reconcileMinors, resolvedMinorIdsOf } from "./open-minors.mjs";
import {
  criticMinorsDisclosureLine,
  renderAuditBundleQualitySection,
  standingAcceptanceChecks,
  writeTrackedCloseEvidenceSnapshot,
} from "./close-quality-readback.mjs";
import { decideVerifyReuse } from "./finish-feature-verify-reuse.mjs";
import { waitForSignedProof } from "./signed-proof-wait.mjs";
import { preflightBrowserEvidence } from "../scripts/browser-evidence-preflight.mjs";
import { scratchScriptProductWrite, UNRESOLVED_WRITE_PLACEHOLDER } from "./guard/scratch-script-write-scan.mjs";
import { isRejectedReadFamilyCommand } from "./guard/shell-grammar.mjs";

test("C116 P0-3: resolvedMinorIdsOf on a passing delta round keeps untouched R1 minors open and resolves only minors whose cited path was in delta diff", () => {
  const entries = [
    { id: "CRF-r1-1", status: "open", scope: "feature f", summary: "README wording", evidence: "README.md:12" },
    { id: "CRF-r1-2", status: "open", scope: "feature f", summary: "Logic edge case", evidence: "src/quest/logic.js:44" },
    { id: "CRF-r1-3", status: "open", scope: "feature f", summary: "UI contrast", evidence: "src/ui/panel.js:88-95" },
    { id: "CRF-r2-1", status: "open", scope: "feature f", summary: "New R2 minor", evidence: "README.md:20" },
  ];
  const deltaHistory = [
    {
      request: { mode: "delta" },
      diff: { changedPaths: ["README.md", "src/fixed-major.js"] },
      verdict: { status: "findings" },
      findings: [
        { id: "CRF-r1-1", status: "fixed" },
        { id: "CRF-r1-2", status: "fixed" },
        { id: "CRF-r1-3", status: "fixed" },
        { id: "CRF-r2-1", status: "open" },
      ],
    },
  ];
  const resolved = resolvedMinorIdsOf(deltaHistory, entries);
  assert.deepEqual([...resolved], ["CRF-r1-1"], "only the minor whose cited file README.md was in delta changedPaths is resolved");
  const { open, resolved: reconciledResolved } = reconcileMinors(entries, resolved);
  assert.deepEqual(open.map((e) => e.id), ["CRF-r1-2", "CRF-r1-3", "CRF-r2-1"], "untouched R1 minors stay open alongside R2 minor");
  assert.deepEqual(reconciledResolved.map((e) => e.id), ["CRF-r1-1"]);

  const fullHistory = [{ request: { mode: "full" }, diff: { changedPaths: ["README.md"] }, verdict: { status: "no-findings" }, findings: [{ id: "CRF-r1-2", status: "fixed" }] }];
  assert.deepEqual([...resolvedMinorIdsOf(fullHistory, entries)], ["CRF-r1-2"], "full passing round resolves carried findings as before");
});

test("C116 P0-3: standingAcceptanceChecks discloses accumulated open minors across rounds", () => {
  const standing = { status: "passed", minors: 1, settled: [] };
  const line = criticMinorsDisclosureLine({ standing, packet: "a".repeat(32), totalOpenMinors: 8 });
  assert.match(line, /8 open minor\(s\)/u);
  assert.match(line, /accumulated across Critic rounds/u);
  const { checks } = standingAcceptanceChecks({ standing, packet: "a".repeat(32), totalOpenMinors: 8 });
  assert.equal(checks.length, 1);
  assert.match(checks[0], /8 open minor\(s\)/u);
});

test("C116 P0-4: writeTrackedCloseEvidenceSnapshot with extraRigorEntries records architecture-fitness present (not missing) and renders open fitness classes consistently", () => {
  const root = mkdtempSync(join(tmpdir(), "c116-p04-"));
  try {
    mkdirSync(join(root, "specs", "onboarding-abc123", "evidence"), { recursive: true });
    writeFileSync(join(root, "docs-placeholder.txt"), "ok\n");
    const extraRigorEntries = [
      {
        body: {
          featureId: "onboarding-abc123",
          observedAt: "2026-12-17T10:00:00.000Z",
          candidate: { commit: "1".repeat(40), tree: "2".repeat(40) },
          fitnessProjection: {
            outcomes: [
              { classId: 1, propertyId: "module-boundaries", outcome: "finding", detail: "boundary check open" },
              { classId: 2, propertyId: "contract-surface", outcome: "pass" },
            ],
          },
        },
      },
    ];
    writeTrackedCloseEvidenceSnapshot({
      root,
      featureId: "onboarding-abc123",
      state: { rigorHistory: [] },
      extraRigorEntries,
    });
    const snap = JSON.parse(readFileSync(join(root, "specs/onboarding-abc123/evidence/close-quality-snapshot.json"), "utf8"));
    const fitRow = snap.rows.find((r) => r.id === "architecture-fitness");
    assert.equal(fitRow?.status, "present", "architecture-fitness row must be present, never missing");
    assert.equal(snap.architectureFitnessGaps.hasBlockingGap, true);
    assert.equal(snap.architectureFitnessGaps.open.length, 1);
    const md = renderAuditBundleQualitySection({ root, featureId: "onboarding-abc123", manifest: { bundleId: "onboarding-abc123", evidence: { items: [] } } });
    assert.doesNotMatch(md, /\| quality-row \| architecture-fitness \| missing \|/u);
    assert.match(md, /\| architecture-fitness \| 1\/module-boundaries \| finding \|/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C116 P0-5: waitForSignedProof marks timeout explicitly signed=false, proofPresent=false and proof-present signed=true, proofPresent=true", () => {
  const root = mkdtempSync(join(tmpdir(), "c116-p05-"));
  try {
    let t = 1_000_000;
    const timeoutRes = waitForSignedProof({
      root,
      proof: "scratch/acceptance-proof-1234567890abcdef.json",
      timeoutSeconds: 1,
      now: () => { t += 1500; return t; },
      pause: () => {},
      observe: () => ({ state: "absent" }),
    });
    assert.equal(timeoutRes.status, "awaiting-signature");
    assert.equal(timeoutRes.code, "PROOF-WAIT-TIMEOUT");
    assert.equal(timeoutRes.signed, false);
    assert.equal(timeoutRes.proofPresent, false);
    assert.match(timeoutRes.repair, /^NOT SIGNED YET/u);

    const presentRes = waitForSignedProof({
      root,
      proof: "scratch/acceptance-proof-1234567890abcdef.json",
      timeoutSeconds: 1,
      now: () => t,
      pause: () => {},
      observe: () => ({ state: "present" }),
    });
    assert.equal(presentRes.status, "proof-present");
    assert.equal(presentRes.signed, true);
    assert.equal(presentRes.proofPresent, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C116 P1-1: decideVerifyReuse reuses passing Verify on miniLowRiskSkip for identical candidate commit and tree, and rejects changed tree", () => {
  const commit = "a".repeat(40);
  const tree = "b".repeat(40);
  const heldVerify = {
    bytes: Buffer.from("{}\n"),
    evidence: { schema: "pipeline.verify-evidence.v0", exitCode: 0, candidate: { commit, tree } },
  };
  const reused = decideVerifyReuse({
    heldVerify,
    stages: ["discard-own-leftovers"],
    rawGit: () => tree,
    candidateHead: commit,
    verifyPath: "specs/f/evidence/verify-candidate.json",
    packet: null,
    root: "/tmp/unused",
    common: () => "/tmp/unused/.git",
    miniLowRiskSkip: true,
  });
  assert.equal(reused.reused, true);
  assert.equal(reused.detail, "mini-low-risk-same-candidate");

  const changedTree = decideVerifyReuse({
    heldVerify,
    stages: ["discard-own-leftovers"],
    rawGit: () => "c".repeat(40),
    candidateHead: commit,
    verifyPath: "specs/f/evidence/verify-candidate.json",
    packet: null,
    root: "/tmp/unused",
    common: () => "/tmp/unused/.git",
    miniLowRiskSkip: true,
  });
  assert.equal(changedTree.reused, false);
  assert.equal(changedTree.reason, "candidate-changed");
});

test("C116 P1-4a: preflightBrowserEvidence on win32 omits raw direct chrome.exe command from detail sentence while keeping wrapperCommand", () => {
  const root = mkdtempSync(join(tmpdir(), "c116-p14-"));
  try {
    const res = preflightBrowserEvidence(
      { rootDir: root, requiredEvidence: "browser-e2e" },
      {
        platform: "win32",
        env: { PROGRAMFILES: "C:\\Program Files" },
        probeFn: () => ({ state: "package-missing", detail: "not installed" }),
        existsSyncFn: (p) => String(p).toLowerCase().includes("chrome.exe"),
        findSystemBrowserFn: () => "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      },
    );
    assert.equal(res.systemBrowserFallback.available, true);
    assert.match(res.detail, /--system-browser-smoke/u);
    assert.doesNotMatch(res.detail, /direct fallback command:/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C116 P0-1: scratchScriptProductWrite transitively scans relative local imports and fails closed on dynamic/escaping imports (Claude G4b/G4c)", () => {
  const root = mkdtempSync(join(tmpdir(), "c116-p01-"));
  try {
    mkdirSync(join(root, "scratch"), { recursive: true });
    writeFileSync(join(root, "scratch", "helper.mjs"), 'import fs from "node:fs";\nfs.appendFileSync("src/quest/logic.js", "// injected");\n');
    writeFileSync(join(root, "scratch", "runner.mjs"), 'import "./helper.mjs";\nconsole.log("ok");\n');
    const found = scratchScriptProductWrite("scratch/runner.mjs", root);
    assert.ok(found !== null, "transitive product write in imported helper must be detected");
    assert.ok(found.candidates.includes("src/quest/logic.js"), `expected src/quest/logic.js in ${JSON.stringify(found.candidates)}`);

    writeFileSync(join(root, "scratch", "dyn.mjs"), 'const p = "./helper.mjs"; await import(p);\n');
    const dynFound = scratchScriptProductWrite("scratch/dyn.mjs", root);
    assert.ok(dynFound !== null && dynFound.candidates.includes(UNRESOLVED_WRITE_PLACEHOLDER), "dynamic import expression must fail closed");

    writeFileSync(join(root, "scratch", "safe-helper.mjs"), 'export const x = 42;\n');
    writeFileSync(join(root, "scratch", "safe-runner.mjs"), 'import { x } from "./safe-helper.mjs"; console.log(x);\n');
    assert.equal(scratchScriptProductWrite("scratch/safe-runner.mjs", root), null, "clean transitive read-only helper stays admitted");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("C116 P0-2: isRejectedReadFamilyCommand catches git -C outside root on POSIX and Windows bare/quoted drive paths (AGY Win G-6)", () => {
  const root = mkdtempSync(join(tmpdir(), "c116-p02-"));
  try {
    assert.equal(isRejectedReadFamilyCommand('git -C D:\\Dev\\TabletApp_agy_none_1 log -n 5', root), true);
    assert.equal(isRejectedReadFamilyCommand('git -C "D:\\Dev\\TabletApp_agy_none_1" show --stat', root), true);
    assert.equal(isRejectedReadFamilyCommand("git.exe -C D:/Dev/TabletApp_agy_none_1 ls-files", root), true);
    assert.equal(isRejectedReadFamilyCommand("git -C ../other-repo log -n 1", root), true);
    assert.equal(isRejectedReadFamilyCommand("git --git-dir=/tmp/other/.git log -n 1", root), true);
    assert.equal(isRejectedReadFamilyCommand(`git -C ${root} log -n 1`, root), false, "in-root git -C stays unaffected");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
