// SPDX-License-Identifier: SUL-1.0
// C72 W2-E (D-B8; PO tile B8; AC-264 is the closest existing accepted criterion, Spec unchanged): a PO residual acceptance is bound to the finding (the digest of the raw finding it already names) and to the
// code region the finding points at (the git blob of its path), not to one Critic packet. A successor round whose open findings are all accepted findings of an earlier, still verifying acceptance, with
// every cited region unchanged, does not ask the PO again; a changed region, an extra finding, a major without its reason class, an expired original or an unreadable region asks again. The signed bytes
// of the acceptance are untouched: the ORIGINAL record is verified with its ORIGINAL arguments, the carry only adds the lineage and region conditions on top of it (ADR-0111 addendum).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { canonicalJson, sha256 } from "../critic-packet-preflight-read.mjs";
import { RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA, loadResidualAcceptanceDepsForPacket, residualAcceptanceRecordPath } from "../critic-verify-readiness-read.mjs";

const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });
const hex = (char, length = 64) => char.repeat(length);
const PACKET = hex("1", 32);
const PAST_AUTHORSHIP = "uncorrectable-past-authorship";

// A repository with two commits: b.txt is the same in both trees, a.txt changed.
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "c72-lineage-")));
  roots.push(root);
  const git = (...args) => {
    const run = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  git("init", "--quiet");
  writeFileSync(join(root, "a.txt"), "one\n");
  writeFileSync(join(root, "b.txt"), "stable\n");
  git("add", "-A");
  git("commit", "--quiet", "-m", "one");
  const first = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
  writeFileSync(join(root, "a.txt"), "two\n");
  git("add", "-A");
  git("commit", "--quiet", "-m", "two");
  const second = { commit: git("rev-parse", "HEAD"), tree: git("rev-parse", "HEAD^{tree}") };
  return { root, first, second };
}

const finding = (path, severity = "minor", text = "the finding text") => ({ severity, path, summary: text });
const idOf = (raw) => sha256(canonicalJson(raw));
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The earlier round's private acceptance record (round one, candidate `first`), as writeResidualAcceptanceRecord leaves it. */
function writeAccepted(common, accepted, findings, { reasonClass } = {}) {
  const record = { criticReceiptSha256: hex("a"), forCommit: accepted.commit, forTree: accepted.tree,
    findings: findings.map((raw) => ({ id: idOf(raw), severity: raw.severity })).sort(byId), ...(reasonClass === undefined ? {} : { reasonClass }) };
  const target = residualAcceptanceRecordPath(common, record.criticReceiptSha256);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${canonicalJson({ schema: RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA, record, consumption: null })}\n`);
  return record;
}

function load(f, { openFindings, authorizeFn, projectDir = f.root }) {
  const receipt = { packetId: PACKET, candidate: { base: hex("b", 40), commit: f.second.commit, tree: f.second.tree }, reviewPass: false };
  return { receipt, deps: loadResidualAcceptanceDepsForPacket({
    gitCommonDir: join(f.root, ".git"), projectDir, criticPacketId: PACKET,
    readConsumedCandidateReceiptFn: () => ({ receipt }), readOpenFindingsFn: () => openFindings, authorizeFn,
  }) };
}
const authorizing = (calls = []) => (input) => { calls.push(input); return { authorized: true, mode: "signature" }; };

test("C72 W2-E D-B8: the same accepted finding in a successor round, its region unchanged, is carried without a new signature", () => {
  const f = fixture();
  const stable = finding("b.txt");
  const record = writeAccepted(join(f.root, ".git"), f.first, [stable]);
  const calls = [];
  const { receipt, deps } = load(f, { openFindings: [stable], authorizeFn: authorizing(calls) });
  assert.notEqual(deps, null, "the successor round finds the acceptance of the earlier round through the finding lineage");
  // What the admission compares (review-admission-read-support-1 residualAcceptanceOutcome): the successor's own candidate, receipt and findings.
  assert.deepEqual(deps.residualAcceptance.candidate, { commit: f.second.commit, tree: f.second.tree });
  assert.equal(deps.residualAcceptance.criticReceiptSha256, sha256(canonicalJson(receipt)));
  assert.deepEqual(deps.residualAcceptance.findings, [{ id: idOf(stable), severity: "minor" }]);
  // The signature is verified for what it signed: the ORIGINAL candidate, receipt and findings, never the successor's.
  const verdict = deps.verifyResidualAcceptanceFn({ candidate: deps.residualAcceptance.candidate, criticReceiptSha256: deps.residualAcceptance.criticReceiptSha256, findings: deps.residualAcceptance.findings });
  assert.equal(verdict.authorized, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].criticReceiptSha256, record.criticReceiptSha256);
  assert.deepEqual(calls[0].candidate, { commit: record.forCommit, tree: record.forTree });
  assert.deepEqual(calls[0].findings, record.findings);
});

test("C72 W2-E D-B8: a changed code region, an extra finding, an unreadable region or no repository asks again", () => {
  const f = fixture();
  const stable = finding("b.txt");
  writeAccepted(join(f.root, ".git"), f.first, [stable, finding("a.txt", "minor", "in the changed file")]);
  assert.equal(load(f, { openFindings: [finding("a.txt", "minor", "in the changed file")], authorizeFn: authorizing() }).deps, null, "the cited file changed between the accepted tree and the successor: the acceptance does not cover it");
  assert.equal(load(f, { openFindings: [stable, finding("b.txt", "minor", "a new finding in an unchanged file")], authorizeFn: authorizing() }).deps, null, "a finding the PO never accepted is new");
  assert.equal(load(f, { openFindings: [finding("missing.txt")], authorizeFn: authorizing() }).deps, null, "a path that does not exist in the trees has no region digest");
  assert.equal(load(f, { openFindings: [{ severity: "minor", summary: "no path" }], authorizeFn: authorizing() }).deps, null, "a finding without a path has no region");
  assert.equal(load(f, { openFindings: [stable], authorizeFn: authorizing(), projectDir: null }).deps, null, "without a repository the region cannot be read");
  assert.equal(load(f, { openFindings: [finding("../outside.txt")], authorizeFn: authorizing() }).deps, null, "a path that leaves the tree is never read");
});

test("C72 W2-E D-B8: an expired or unverifiable original acceptance carries nothing; a major needs its recorded reason class", () => {
  const f = fixture();
  const stable = finding("b.txt");
  writeAccepted(join(f.root, ".git"), f.first, [stable]);
  const { deps } = load(f, { openFindings: [stable], authorizeFn: () => ({ authorized: false, code: "CRITICAL-PROOF-EXPIRED" }) });
  assert.ok(deps === null || deps.verifyResidualAcceptanceFn({ candidate: deps.residualAcceptance.candidate, criticReceiptSha256: deps.residualAcceptance.criticReceiptSha256, findings: deps.residualAcceptance.findings }).authorized !== true,
    "the original signature expired: the successor is not admitted by it");
  const major = finding("b.txt", "major", "a major in an unchanged file");
  const g = fixture();
  writeAccepted(join(g.root, ".git"), g.first, [major]);
  assert.equal(load(g, { openFindings: [major], authorizeFn: authorizing() }).deps, null, "a major accepted without a reason class is never carried");
  const h = fixture();
  writeAccepted(join(h.root, ".git"), h.first, [major], { reasonClass: PAST_AUTHORSHIP });
  const carried = load(h, { openFindings: [major], authorizeFn: authorizing() }).deps;
  assert.notEqual(carried, null, "a major accepted with the uncorrectable-past-authorship class is carried while its region is unchanged");
  assert.equal(carried.residualAcceptance.reasonClass, PAST_AUTHORSHIP);
});

test("C72 W2-E D-B8: a successor that has its own record is read as before, and a round with no acceptance at all gets nothing", () => {
  const f = fixture();
  const stable = finding("b.txt");
  const { receipt, deps: none } = load(f, { openFindings: [stable], authorizeFn: authorizing() });
  assert.equal(none, null, "no acceptance anywhere: the PO is asked");
  const direct = { criticReceiptSha256: sha256(canonicalJson(receipt)), forCommit: f.second.commit, forTree: f.second.tree, findings: [{ id: idOf(stable), severity: "minor" }] };
  const target = residualAcceptanceRecordPath(join(f.root, ".git"), direct.criticReceiptSha256);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${canonicalJson({ schema: RESIDUAL_ACCEPTANCE_PRIVATE_SCHEMA, record: direct, consumption: null })}\n`);
  const { deps } = load(f, { openFindings: [stable], authorizeFn: authorizing() });
  assert.equal(deps.residualAcceptance.carriedFrom, undefined, "a direct record is not a carry");
  assert.equal(deps.residualAcceptance.criticReceiptSha256, direct.criticReceiptSha256);
});
